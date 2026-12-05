import { Router } from 'express'
import prisma from '../lib/prisma.js'
import { requireAuth, requirePerm } from '../middleware/auth.js'
import { can } from '../lib/permissions.js'
import logger from '../lib/logger.js'
import { nextSaleNumber } from '../lib/numbering.js'
import { audit } from '../lib/activity.js'
import { LIST_LIMIT } from './tickets.js'

const router = Router()
router.use(requireAuth)

// Thrown inside a transaction to roll it back and answer with a 400
class SaleError extends Error {}

// Generate sale number: INV-YYYY-NNNN (pass the transaction client when inside one)
export async function generateSaleNumber(db = prisma) {
  return nextSaleNumber(db)
}

// GET /api/sales
router.get('/', requirePerm('invoices'), async (req, res) => {
  try {
    const { search } = req.query
    const where = {}
    if (search) {
      where.OR = [
        { saleNumber: { contains: search } },
        { customer: { name: { contains: search } } },
        { customer: { phone: { contains: search } } }
      ]
    }
    // Without a search, the latest 300 (older invoices are found by number or client); lines carry the item's name only
    const take = search ? undefined : LIST_LIMIT
    const [sales, total] = await Promise.all([
      prisma.sale.findMany({
        where,
        include: { customer: true, createdBy: { select: { name: true } }, items: { include: { inventoryItem: { select: { id: true, name: true, type: true } } } }, debtEntry: true, refund: true },
        orderBy: { createdAt: 'desc' },
        take
      }),
      prisma.sale.count({ where })
    ])
    res.json({ sales, total, limited: sales.length < total })
  } catch (err) {
    logger.error('List sales error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// GET /api/sales/:id
router.get('/:id', requirePerm('invoices', 'debts'), async (req, res) => {
  try {
    const sale = await prisma.sale.findUnique({
      where: { id: req.params.id },
      include: { customer: true, items: { include: { inventoryItem: true } }, repairTicket: true, debtEntry: true }
    })
    if (!sale) return res.status(404).json({ error: 'Sale not found' })
    // Never leak repair ticket details (password, diagnosis, costs) if Tickets is closed for this user
    if (sale.repairTicket && !can(req.user, 'tickets')) {
      sale.repairTicket = { id: sale.repairTicket.id, ticketNumber: sale.repairTicket.ticketNumber }
    }
    res.json({ sale })
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' })
  }
})

// POST /api/sales — create sale from POS
router.post('/', requirePerm('pos'), async (req, res) => {
  try {
    const { customerId, repairTicketId, items, discount, tradeInCredit, paymentMethod, amountPaid, notes } = req.body

    if (repairTicketId && !can(req.user, 'tickets')) {
      return res.status(403).json({ error: 'Insufficient permissions' })
    }

    if (!items || items.length === 0) return res.status(400).json({ error: 'At least one item is required' })
    for (const item of items) {
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) return res.status(400).json({ error: 'Item quantity must be a positive whole number' })
      if (!(parseFloat(item.unitPrice) >= 0)) return res.status(400).json({ error: 'Item price cannot be negative' })
    }

    // Calculate totals
    let subtotal = 0
    for (const item of items) {
      subtotal += item.unitPrice * item.quantity
    }
    const total = subtotal - (discount || 0) - (tradeInCredit || 0)
    if (total < 0) return res.status(400).json({ error: 'Discount and trade-in credit cannot exceed the subtotal' })
    // CREDIT means "pay later": nothing is collected now, whatever the POS sends
    const paid = paymentMethod === 'CREDIT' ? 0 : (amountPaid !== undefined ? parseFloat(amountPaid) : total)
    const change = Math.max(0, paid - total)

    // Determine status
    let status = 'COMPLETED'
    if (paymentMethod === 'CREDIT') status = 'CREDIT'
    else if (paymentMethod === 'SPLIT' && paid < total) status = 'CREDIT'

    if (status === 'CREDIT' && !customerId) {
      return res.status(400).json({ error: 'A customer is required for credit sales' })
    }
    // A cash sale paid short would silently lose the rest: it must be a Split sale (rest becomes a debt)
    if (status === 'COMPLETED' && paid < total - 0.001) {
      return res.status(400).json({ error: 'The amount paid is less than the total. Use Split to record the rest as a debt.' })
    }
    if (!(paid >= 0)) return res.status(400).json({ error: 'The amount paid cannot be negative' })

    // Sale, stock decrement and debt are saved together or not at all
    const sale = await prisma.$transaction(async (tx) => {
      // Stock check: refuse to sell more than is on hand, and read authoritative buyPrice from DB
      const resolvedCosts = new Map()
      for (const item of items) {
        if (!item.inventoryItemId) continue
        const stock = await tx.inventoryItem.findUnique({ where: { id: item.inventoryItemId } })
        if (!stock || !stock.isActive) throw new SaleError(`Item not found: ${item.description || item.name}`)
        if (stock.quantity < item.quantity) {
          throw new SaleError(`Not enough stock for ${stock.name} (available: ${stock.quantity})`)
        }
        resolvedCosts.set(item.inventoryItemId, parseFloat(stock.buyPrice) || 0)
        await tx.inventoryItem.update({
          where: { id: item.inventoryItemId },
          data: { quantity: { decrement: item.quantity } }
        })
      }

      const created = await tx.sale.create({
        data: {
          saleNumber: await generateSaleNumber(tx),
          customerId: customerId || null,
          repairTicketId: repairTicketId || null,
          createdById: req.user.id,
          subtotal, discountAmount: discount || 0, tradeInCredit: tradeInCredit || 0,
          total, amountPaid: Math.min(paid, total), change,
          paymentMethod: paymentMethod || 'CASH', status,
          notes: notes || null,
          items: {
            create: items.map(item => ({
              inventoryItemId: item.inventoryItemId || null,
              description: item.description || item.name,
              quantity: item.quantity,
              unitCost: item.inventoryItemId ? resolvedCosts.get(item.inventoryItemId) : (item.unitCost || 0),
              unitPrice: item.unitPrice,
              subtotal: item.unitPrice * item.quantity,
              warrantyDays: item.warrantyDays || 0
            }))
          }
        },
        include: { customer: true, items: { include: { inventoryItem: true } } }
      })

      // Auto-create debt if credit/split
      if (status === 'CREDIT') {
        const debtAmount = total - Math.min(paid, total)
        await tx.debtEntry.create({
          data: {
            customerId,
            saleId: created.id,
            type: 'SALE_CREDIT',
            totalAmount: debtAmount,
            paidAmount: 0,
            remaining: debtAmount,
            status: 'OPEN'
          }
        })
      }

      return created
    })

    if (parseFloat(discount) > 0) audit(req, 'sale_discount', sale.saleNumber, { discount: parseFloat(discount), total })
    res.status(201).json({ sale })
  } catch (err) {
    if (err instanceof SaleError) return res.status(400).json({ error: err.message })
    logger.error('Create sale error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// POST /api/sales/:id/refund — full refund: items back in stock, money handed back
router.post('/:id/refund', requirePerm('invoices'), requirePerm('refunds'), async (req, res) => {
  try {
    const sale = await prisma.sale.findUnique({
      where: { id: req.params.id },
      include: { items: true, debtEntry: true, refund: true }
    })
    if (!sale) return res.status(404).json({ error: 'Sale not found' })
    if (sale.status === 'REFUNDED' || sale.refund) return res.status(400).json({ error: 'This sale is already refunded' })
    if (sale.repairTicketId) return res.status(400).json({ error: 'Repair invoices cannot be refunded here. Use a warranty claim instead.' })

    // Everything the customer actually paid: at the till plus any later debt payments
    const debtPaid = sale.debtEntry ? parseFloat(sale.debtEntry.paidAmount) : 0
    const amount = parseFloat(sale.amountPaid) + debtPaid
    const cost = sale.items.reduce((s, i) => s + parseFloat(i.unitCost || 0) * i.quantity, 0)

    const updated = await prisma.$transaction(async (tx) => {
      for (const item of sale.items) {
        if (!item.inventoryItemId) continue
        await tx.inventoryItem.update({
          where: { id: item.inventoryItemId },
          data: { quantity: { increment: item.quantity } }
        })
      }

      // Nothing more is owed on a refunded sale
      if (sale.debtEntry && sale.debtEntry.status !== 'SETTLED') {
        await tx.debtEntry.update({
          where: { id: sale.debtEntry.id },
          data: { remaining: 0, status: 'SETTLED', notes: `Closed by refund of ${sale.saleNumber}` }
        })
      }

      await tx.refund.create({
        data: {
          saleId: sale.id,
          amount,
          revenue: parseFloat(sale.total),
          cost,
          reason: req.body.reason || null,
          createdById: req.user.id
        }
      })

      return tx.sale.update({
        where: { id: sale.id },
        data: { status: 'REFUNDED' },
        include: { customer: true, items: { include: { inventoryItem: true } }, debtEntry: true, refund: true }
      })
    })

    audit(req, 'sale_refund', sale.saleNumber, { amount, reason: req.body.reason || '' })
    res.json({ sale: updated, refundedAmount: amount })
  } catch (err) {
    logger.error('Refund sale error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ── Correcting what a client owes after the sale (an invoice edit, or a repair whose price changed) ──
// Money rules, so the books stay true:
// - a total that stays or grows: the paid amount stays, the rest is a client debt (a client is needed);
//   payNow is collected now (added to the till money the same day, a debt payment on an older invoice)
// - a total below what the client already paid: only the same day (cash given back is today's cash)
// - never below a repair deposit (that cash came in on an earlier day)

/** What the money looks like after the total changes, or a SaleError saying why it cannot */
export function planMoney(sale, total, payNow, cid) {
  const debtPaid = sale.debtEntry ? parseFloat(sale.debtEntry.paidAmount) : 0
  const oldPaid = parseFloat(sale.amountPaid)
  const deposit = parseFloat(sale.depositApplied || 0)
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const sameDay = sale.createdAt >= today
  let tillPaid = oldPaid
  if (total - debtPaid < oldPaid) {
    if (!sameDay) throw new SaleError('GIVE_BACK_OLD')
    tillPaid = total - debtPaid
    if (tillPaid < deposit) throw new SaleError('The client already paid more than the new total')
  } else if (sameDay) {
    tillPaid = Math.min(oldPaid + payNow, total - debtPaid)
  }
  const owed = total - tillPaid - debtPaid
  if (owed > 0.001 && !cid) throw new SaleError('A customer is required when something is left to pay')
  return { tillPaid, owed, debtPaid, sameDay, payNow, giveBack: Math.max(0, oldPaid - tillPaid) }
}

/** The sale's own money columns for that plan */
export function moneyFields(sale, plan) {
  const owing = plan.owed > 0.001
  return {
    amountPaid: plan.tillPaid, change: 0, status: owing ? 'CREDIT' : 'COMPLETED',
    paymentMethod: owing ? (plan.tillPaid > 0 || plan.debtPaid > 0 ? 'SPLIT' : 'CREDIT') : (['CREDIT', 'SPLIT'].includes(sale.paymentMethod) ? 'CASH' : sale.paymentMethod)
  }
}

/** Inside a transaction, after the sale row was updated: the debt follows (created, resized, or closed) */
export async function applyDebt(tx, sale, plan, total, cid) {
  const owing = plan.owed > 0.001
  let debt = sale.debtEntry
  if (owing && !debt) {
    debt = await tx.debtEntry.create({
      data: {
        customerId: cid, saleId: sale.id, repairTicketId: sale.repairTicketId || null, type: sale.repairTicketId ? 'REPAIR_CREDIT' : 'SALE_CREDIT',
        totalAmount: total - plan.tillPaid, paidAmount: 0, remaining: plan.owed, status: 'OPEN'
      }
    })
  } else if (debt) {
    await tx.debtEntry.update({
      where: { id: debt.id },
      data: {
        customerId: cid || debt.customerId, totalAmount: total - plan.tillPaid, remaining: Math.max(0, plan.owed),
        status: !owing ? 'SETTLED' : plan.debtPaid > 0 ? 'PARTIAL' : 'OPEN'
      }
    })
  }
  // An older invoice: what the client pays now is a debt payment dated today
  if (owing && !plan.sameDay && plan.payNow > 0) {
    const pay = Math.min(plan.payNow, plan.owed)
    await tx.debtPayment.create({ data: { debtEntryId: debt.id, amount: pay, notes: `Invoice ${sale.saleNumber} corrected` } })
    await tx.debtEntry.update({
      where: { id: debt.id },
      data: { paidAmount: plan.debtPaid + pay, remaining: plan.owed - pay, status: plan.owed - pay <= 0.001 ? 'SETTLED' : 'PARTIAL' }
    })
    await tx.sale.update({ where: { id: sale.id }, data: { status: plan.owed - pay <= 0.001 ? 'COMPLETED' : 'CREDIT' } })
  }
}

export { SaleError }

// PUT /api/sales/:id — correct an invoice after the sale (the client swaps an item, the price changes…).
// Stock follows the new lines, the debt follows the new total (rules above).
// Repair invoices are not changed here (their price is corrected on the repair), nor refunded ones.
router.put('/:id', requirePerm('invoices'), requirePerm('corrections'), async (req, res) => {
  try {
    const { items, discount, customerId, notes } = req.body
    const sale = await prisma.sale.findUnique({
      where: { id: req.params.id },
      include: { items: true, debtEntry: true, refund: true }
    })
    if (!sale) return res.status(404).json({ error: 'Sale not found' })
    if (sale.status === 'REFUNDED' || sale.refund) return res.status(400).json({ error: 'A refunded invoice cannot be changed' })
    if (sale.repairTicketId) return res.status(400).json({ error: 'A repair invoice cannot be changed here' })

    if (!Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'At least one item is required' })
    for (const item of items) {
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) return res.status(400).json({ error: 'Item quantity must be a positive whole number' })
      if (!(parseFloat(item.unitPrice) >= 0)) return res.status(400).json({ error: 'Item price cannot be negative' })
      if (!item.inventoryItemId && !String(item.description || item.name || '').trim()) return res.status(400).json({ error: 'Each line needs an item or a description' })
    }

    const subtotal = items.reduce((sum, i) => sum + parseFloat(i.unitPrice) * i.quantity, 0)
    const disc = discount === undefined ? parseFloat(sale.discountAmount) : (parseFloat(discount) || 0)
    const total = subtotal - disc - parseFloat(sale.tradeInCredit)
    if (total < 0) return res.status(400).json({ error: 'Discount and trade-in credit cannot exceed the subtotal' })

    const cid = customerId === undefined ? sale.customerId : (customerId || null)
    const plan = planMoney(sale, total, Math.max(0, parseFloat(req.body.payNow) || 0), cid)

    const updated = await prisma.$transaction(async (tx) => {
      // Old lines go back on the shelf, then the new ones are taken from it
      const oldCost = new Map()
      for (const line of sale.items) {
        if (!line.inventoryItemId) continue
        if (!oldCost.has(line.inventoryItemId)) oldCost.set(line.inventoryItemId, parseFloat(line.unitCost) || 0)
        await tx.inventoryItem.update({ where: { id: line.inventoryItemId }, data: { quantity: { increment: line.quantity } } })
      }
      const lines = []
      for (const item of items) {
        let cost = parseFloat(item.unitCost) || 0
        if (item.inventoryItemId) {
          const stock = await tx.inventoryItem.findUnique({ where: { id: item.inventoryItemId } })
          if (!stock || (!stock.isActive && !oldCost.has(item.inventoryItemId))) throw new SaleError(`Item not found: ${item.description || item.name}`)
          if (stock.quantity < item.quantity) throw new SaleError(`Not enough stock for ${stock.name} (available: ${stock.quantity})`)
          cost = oldCost.has(item.inventoryItemId) ? oldCost.get(item.inventoryItemId) : parseFloat(stock.buyPrice) || 0
          await tx.inventoryItem.update({ where: { id: item.inventoryItemId }, data: { quantity: { decrement: item.quantity } } })
        }
        lines.push({
          inventoryItemId: item.inventoryItemId || null,
          description: item.description || item.name || '',
          quantity: item.quantity, unitCost: cost, unitPrice: item.unitPrice,
          subtotal: parseFloat(item.unitPrice) * item.quantity, warrantyDays: item.warrantyDays || 0
        })
      }
      await tx.saleItem.deleteMany({ where: { saleId: sale.id } })
      await tx.sale.update({
        where: { id: sale.id },
        data: {
          customerId: cid, subtotal, discountAmount: disc, total, ...moneyFields(sale, plan),
          notes: notes === undefined ? sale.notes : (notes || null),
          items: { create: lines }
        }
      })
      await applyDebt(tx, sale, plan, total, cid)
      return tx.sale.findUnique({
        where: { id: sale.id },
        include: { customer: true, items: { include: { inventoryItem: true } }, debtEntry: true }
      })
    })

    audit(req, 'sale_edit', sale.saleNumber, { total: [Number(sale.total), total], ...(plan.giveBack > 0 ? { giveBack: plan.giveBack } : {}) })
    res.json({ sale: updated, giveBack: plan.giveBack })
  } catch (err) {
    if (err instanceof SaleError) return res.status(400).json({ error: err.message })
    logger.error('Edit sale error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

export default router
