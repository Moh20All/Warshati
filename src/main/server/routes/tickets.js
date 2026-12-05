import { Router } from 'express'
import prisma from '../lib/prisma.js'
import { requireAuth, requirePerm } from '../middleware/auth.js'
import { can, ownRepairsOnly, MY_REPAIRS } from '../lib/permissions.js'
import logger from '../lib/logger.js'
import { generateSaleNumber, planMoney, moneyFields, applyDebt, SaleError } from './sales.js'
import { nextTicketNumber } from '../lib/numbering.js'
import { rememberDevice } from '../lib/catalog.js'
import { repairmanShare } from './repairmen.js'
import { audit } from '../lib/activity.js'

const router = Router()
router.use(requireAuth)
// The Tickets permission opens every ticket. A repairman's login without it works on the repairs given to him.
router.use(requirePerm('tickets', MY_REPAIRS))

/** Extra filter for the lists: a repairman sees his own repairs */
const mine = (req) => (ownRepairsOnly(req.user) ? { repairmanId: req.user.repairmanId } : {})

// Routes on one ticket: somebody else's repair does not exist for a repairman
router.param('id', async (req, res, next, id) => {
  try {
    if (ownRepairsOnly(req.user)) {
      const t = await prisma.repairTicket.findUnique({ where: { id }, select: { repairmanId: true } })
      if (!t || t.repairmanId !== req.user.repairmanId) return res.status(404).json({ error: 'Ticket not found' })
    }
    next()
  } catch (err) { next(err) }
})

// What a repairman may not change on his repair: who it belongs to, and the money taken at the counter
const COUNTER_FIELDS = ['customerName', 'customerPhone', 'deposit', 'repairmanId', 'repairmanPay', 'priority', 'warrantyDays']
// He moves his repair forward; cancelling and handing it back (the invoice) stay at the counter
const REPAIRMAN_STEPS = ['WAITING_PARTS', 'IN_REPAIR', 'DONE']

/** '' or null from an emptied price box → null (0 for the parts cost) */
const price = (v, empty = null) => (v === '' || v === null ? empty : v)

// Generate TKT number: TKT-YYYY-NNNN (pass the transaction client when inside one)
export async function generateTicketNumber(db = prisma) {
  return nextTicketNumber(db)
}

// Repair warranty when a shop has no setting yet
export const DEFAULT_WARRANTY_DAYS = 5
// Lists stop at this many rows when nothing is searched (a year of a busy shop is thousands)
export const LIST_LIMIT = 300

/** Warranty days for a new ticket: the typed value (0 allowed), otherwise the store's default */
export async function warrantyFor(db, typed) {
  const days = parseInt(typed)
  if (Number.isFinite(days) && days >= 0) return days
  const store = await db.store.findFirst({ select: { warrantyDays: true } })
  return store?.warrantyDays ?? DEFAULT_WARRANTY_DAYS
}

/** repairmanId (anyone) and repairmanPay (who manages the repairmen; empty = from his rule at delivery) sent with a ticket */
function repairmanFields(req, body) {
  const data = {}
  if (body.repairmanId !== undefined) data.repairmanId = body.repairmanId || null
  if (body.repairmanPay !== undefined && can(req.user, 'repairmen')) {
    data.repairmanPay = body.repairmanPay === '' || body.repairmanPay === null ? null : Math.max(0, parseFloat(body.repairmanPay) || 0)
  }
  return data
}

const validTransitions = {
  DIAGNOSING: ['WAITING_PARTS', 'IN_REPAIR', 'DONE', 'CANCELLED'],
  WAITING_PARTS: ['IN_REPAIR', 'DONE', 'CANCELLED'],
  IN_REPAIR: ['DONE', 'WAITING_PARTS', 'CANCELLED'],
  DONE: ['DELIVERED', 'CANCELLED'],
  DELIVERED: [],
  CANCELLED: []
}

// GET /api/tickets
router.get('/', async (req, res) => {
  try {
    const { search, status } = req.query
    const where = { ...mine(req) }
    if (status) where.status = status
    if (search) {
      where.OR = [
        { ticketNumber: { contains: search } },
        // A scanned ticket barcode holds only the digits: "20260051" = TKT-2026-0051
        ...(/^\d{8,}$/.test(search) ? [{ ticketNumber: `TKT-${search.slice(0, 4)}-${search.slice(4)}` }] : []),
        { imei: { contains: search } },
        { customer: { name: { contains: search } } },
        { customer: { phone: { contains: search } } }
      ]
    }
    // Without a search, the list is the latest 300: older tickets are found by number, IMEI or client
    const take = search ? undefined : LIST_LIMIT
    const [tickets, total] = await Promise.all([
      prisma.repairTicket.findMany({ where, include: { customer: true, createdBy: { select: { name: true } } }, orderBy: { receivedAt: 'desc' }, take }),
      prisma.repairTicket.count({ where })
    ])
    res.json({ tickets, total, limited: tickets.length < total })
  } catch (err) {
    logger.error('List tickets error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// GET /api/tickets/:id
router.get('/:id', async (req, res) => {
  try {
    const ticket = await prisma.repairTicket.findUnique({
      where: { id: req.params.id },
      include: {
        customer: true,
        createdBy: { select: { name: true } },
        checkIn: true,
        warrantyClaims: true,
        sale: true,
        debtEntry: { include: { payments: true } },
        repairman: true
      }
    })
    if (!ticket) return res.status(404).json({ error: 'Ticket not found' })
    // The repairman's pay is the business of whoever manages the repairmen
    if (!can(req.user, 'repairmen')) {
      delete ticket.repairmanPay
      if (ticket.repairman) ticket.repairman = { id: ticket.repairman.id, name: ticket.repairman.name }
    }
    res.json({ ticket })
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' })
  }
})

// POST /api/tickets — create directly (no check-in needed)
router.post('/', requirePerm('tickets'), async (req, res) => {
  try {
    const { checkInId, customerId, customerName, customerPhone, deviceBrand, deviceModel, imei, devicePassword, color, condition, issueDesc, diagnosis, partsUsedNotes, estimatedCost, finalCost, partsCost, deposit, priority, estimatedDoneAt, warrantyDays } = req.body

    if (!deviceBrand || !deviceModel || !issueDesc) {
      return res.status(400).json({ error: 'Device brand, model, and issue description are required' })
    }
    if (!customerId && !customerName) {
      return res.status(400).json({ error: 'Customer name is required' })
    }

    // Customer, ticket and check-in conversion are saved together or not at all
    const ticket = await prisma.$transaction(async (tx) => {
      // Find or create customer
      let finalCustomerId = customerId
      if (!finalCustomerId) {
        // Try to find existing customer by phone first
        let customer = null
        if (customerPhone) {
          customer = await tx.customer.findFirst({ where: { phone: customerPhone } })
        }
        if (!customer) {
          // Create new customer with just name (+ optional phone)
          customer = await tx.customer.create({
            data: { name: customerName, phone: customerPhone || null }
          })
        }
        finalCustomerId = customer.id
      }

      const created = await tx.repairTicket.create({
        data: {
          ticketNumber: await generateTicketNumber(tx), customerId: finalCustomerId, createdById: req.user.id,
          checkInId: checkInId || null,
          deviceBrand, deviceModel, imei: imei || null,
          devicePassword: devicePassword || null, color: color || null, condition: condition || null,
          issueDesc, diagnosis: diagnosis || null, partsUsedNotes: partsUsedNotes || null,
          estimatedCost: estimatedCost || null, finalCost: finalCost || null, partsCost: partsCost || 0, deposit: deposit || 0,
          priority: priority || 'NORMAL',
          estimatedDoneAt: estimatedDoneAt ? new Date(estimatedDoneAt) : null,
          warrantyDays: await warrantyFor(tx, warrantyDays),
          ...repairmanFields(req, req.body)
        },
        include: { customer: true }
      })

      // Deposit taken at drop-off counts as cash on this day
      if (parseFloat(deposit) > 0) {
        await tx.repairDeposit.create({ data: { repairTicketId: created.id, amount: parseFloat(deposit) } })
      }

      // Mark check-in as converted (if from check-in)
      if (checkInId) {
        await tx.checkIn.update({
          where: { id: checkInId },
          data: { convertedAt: new Date() }
        })
      }

      return created
    })

    await rememberDevice(prisma, { category: req.body.deviceCategory, brand: deviceBrand, model: deviceModel })
    res.status(201).json({ ticket })
  } catch (err) {
    logger.error('Create ticket error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// PUT /api/tickets/:id — update ticket details
router.put('/:id', async (req, res) => {
  try {
    if (ownRepairsOnly(req.user)) for (const k of COUNTER_FIELDS) delete req.body[k]
    const { diagnosis, partsUsedNotes, estimatedCost, finalCost, partsCost, deposit, priority, estimatedDoneAt } = req.body
    const data = {}
    // Device and problem can be corrected any time (they only describe the repair)
    for (const k of ['deviceBrand', 'deviceModel', 'issueDesc']) {
      if (req.body[k] !== undefined) {
        if (!String(req.body[k]).trim()) return res.status(400).json({ error: 'Device brand, model, and issue description are required' })
        data[k] = String(req.body[k]).trim()
      }
    }
    for (const k of ['imei', 'devicePassword', 'color', 'condition']) {
      if (req.body[k] !== undefined) data[k] = req.body[k] || null
    }
    if (req.body.warrantyDays !== undefined && Number.isFinite(parseInt(req.body.warrantyDays))) data.warrantyDays = Math.max(0, parseInt(req.body.warrantyDays))
    if (diagnosis !== undefined) data.diagnosis = diagnosis
    if (partsUsedNotes !== undefined) data.partsUsedNotes = partsUsedNotes
    if (estimatedCost !== undefined) data.estimatedCost = price(estimatedCost)
    if (finalCost !== undefined) data.finalCost = price(finalCost)
    if (partsCost !== undefined) data.partsCost = price(partsCost, 0)
    if (priority !== undefined) data.priority = priority
    if (estimatedDoneAt !== undefined) data.estimatedDoneAt = estimatedDoneAt ? new Date(estimatedDoneAt) : null

    const current = await prisma.repairTicket.findUnique({ where: { id: req.params.id }, include: { sale: true } })
    if (!current) return res.status(404).json({ error: 'Ticket not found' })
    // Once the repair is invoiced the parts cost and the repairman's share are fixed. The price can still be
    // corrected (Corrections permission): the invoice and the debt follow, with the money rules of PUT /sales/:id
    let reprice = null
    if (current.sale) {
      delete data.finalCost
      delete data.partsCost
      const wanted = parseFloat(price(finalCost))
      if (Number.isFinite(wanted) && wanted >= 0 && wanted !== parseFloat(current.finalCost)) {
        if (!can(req.user, 'corrections') || ownRepairsOnly(req.user)) return res.status(403).json({ error: 'Insufficient permissions' })
        reprice = wanted
      }
    } else {
      Object.assign(data, repairmanFields(req, req.body))
    }

    // A deposit change is real cash in (or refunded, if lowered) today
    const depositDelta = deposit !== undefined ? (parseFloat(deposit) || 0) - parseFloat(current.deposit || 0) : 0
    if (depositDelta !== 0) {
      if (current.sale) return res.status(400).json({ error: 'The deposit cannot change after the ticket is invoiced' })
      if ((parseFloat(deposit) || 0) < 0) return res.status(400).json({ error: 'Deposit cannot be negative' })
      data.deposit = parseFloat(deposit) || 0
    }

    // A typo in the customer's name or phone is fixed on the customer himself
    const customer = {}
    if (req.body.customerName !== undefined && String(req.body.customerName).trim()) customer.name = String(req.body.customerName).trim()
    if (req.body.customerPhone !== undefined) customer.phone = req.body.customerPhone || null

    const ticket = await prisma.$transaction(async (tx) => {
      if (depositDelta !== 0) {
        await tx.repairDeposit.create({ data: { repairTicketId: current.id, amount: depositDelta } })
      }
      if (Object.keys(customer).length) await tx.customer.update({ where: { id: current.customerId }, data: customer })
      if (reprice !== null) {
        const sale = await tx.sale.findUnique({ where: { id: current.sale.id }, include: { debtEntry: true } })
        const plan = planMoney(sale, reprice, 0, sale.customerId)
        await tx.sale.update({ where: { id: sale.id }, data: { subtotal: reprice, total: reprice, ...moneyFields(sale, plan) } })
        await tx.saleItem.updateMany({ where: { saleId: sale.id }, data: { unitPrice: reprice, subtotal: reprice } })
        await applyDebt(tx, sale, plan, reprice, sale.customerId)
        data.finalCost = reprice
      }
      return tx.repairTicket.update({
        where: { id: req.params.id },
        data,
        include: { customer: true }
      })
    })
    // A repair price changed after it was set is worth a line in the activity log
    const newCost = parseFloat(finalCost)
    if (Number.isFinite(newCost) && current.finalCost != null && newCost !== parseFloat(current.finalCost)) {
      audit(req, 'ticket_price', current.ticketNumber, { price: [Number(current.finalCost), newCost] })
    }
    res.json({ ticket })
  } catch (err) {
    if (err instanceof SaleError) return res.status(400).json({ error: err.message })
    logger.error('Update ticket error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// DELETE /api/tickets/:id — (Corrections permission) for a ticket made by mistake: its parts go back to stock.
// Not once money moved (invoice or deposit): those stay in the books, cancel the ticket instead.
router.delete('/:id', requirePerm('tickets'), requirePerm('corrections'), async (req, res) => {
  try {
    const ticket = await prisma.repairTicket.findUnique({
      where: { id: req.params.id },
      include: { sale: true, parts: true, _count: { select: { deposits: true, warrantyClaims: true } } }
    })
    if (!ticket) return res.status(404).json({ error: 'Ticket not found' })
    if (ticket.sale || ticket._count.deposits || ticket._count.warrantyClaims) return res.status(400).json({ error: 'LOCKED' })

    await prisma.$transaction(async (tx) => {
      for (const p of ticket.parts) {
        await tx.inventoryItem.update({ where: { id: p.inventoryItemId }, data: { quantity: { increment: p.quantity } } })
      }
      await tx.repairPart.deleteMany({ where: { repairTicketId: ticket.id } })
      await tx.warrantyClaim.updateMany({ where: { newTicketId: ticket.id }, data: { newTicketId: null } })
      await tx.repairTicket.delete({ where: { id: ticket.id } })
      // Its check-in is waiting again
      if (ticket.checkInId) await tx.checkIn.update({ where: { id: ticket.checkInId }, data: { convertedAt: null } })
    })
    audit(req, 'ticket_delete', ticket.ticketNumber, { device: `${ticket.deviceBrand} ${ticket.deviceModel}`, parts: ticket.parts.length })
    res.json({ success: true })
  } catch (err) {
    logger.error('Delete ticket error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// POST /api/tickets/:id/transition — change status
router.post('/:id/transition', async (req, res) => {
  try {
    const { status, finalCost, partsCost, paymentMethod } = req.body
    const ticket = await prisma.repairTicket.findUnique({ where: { id: req.params.id }, include: { sale: true, repairman: true } })
    if (!ticket) return res.status(404).json({ error: 'Ticket not found' })

    if (ownRepairsOnly(req.user) && !REPAIRMAN_STEPS.includes(status)) return res.status(403).json({ error: 'Insufficient permissions' })
    const allowed = validTransitions[ticket.status] || []
    if (!allowed.includes(status)) {
      return res.status(400).json({ error: `Cannot transition from ${ticket.status} to ${status}` })
    }

    // DONE requires finalCost
    if (status === 'DONE' && !ticket.finalCost && !finalCost) {
      return res.status(400).json({ error: 'Final cost is required to mark as Done' })
    }

    // Capture finalCost/partsCost if provided during transition to DONE
    const data = { status }
    if (status === 'DONE' && finalCost) {
      data.finalCost = finalCost
      if (partsCost !== undefined) data.partsCost = partsCost
    }

    const needsInvoice = status === 'DELIVERED' && !ticket.sale
    if (needsInvoice && !paymentMethod) {
      return res.status(400).json({ error: 'Payment method (CASH/CREDIT) is required to deliver and create an invoice' })
    }
    if (status === 'DELIVERED') data.deliveredAt = new Date()
    // The repairman's share (typed, or from his rule) is fixed on delivery
    if (status === 'DELIVERED' && ticket.repairman) {
      data.repairmanPay = ticket.repairmanPay != null ? parseFloat(ticket.repairmanPay)
        : repairmanShare(ticket.repairman, finalCost || ticket.finalCost, partsCost !== undefined ? partsCost : ticket.partsCost)
    }

    // Invoice, debt and status change are saved together or not at all
    const updated = await prisma.$transaction(async (tx) => {
      // DELIVERED logic: Auto-create sale if missing
      if (needsInvoice) {
        const costToCustomer = parseFloat(finalCost || ticket.finalCost || 0)
        const costOfParts = parseFloat(partsCost !== undefined ? partsCost : (ticket.partsCost || 0))
        const repairCost = costOfParts + (data.repairmanPay || 0) // his share is a cost of this repair
        // The deposit was already counted as cash when received; it only reduces what is due now
        const depositApplied = Math.min(parseFloat(ticket.deposit || 0), costToCustomer)
        const amountDue = costToCustomer - depositApplied
        const amountPaid = paymentMethod === 'CREDIT' ? depositApplied : costToCustomer
        const owed = costToCustomer - amountPaid

        // Create the sale linking it to this ticket
        const newSale = await tx.sale.create({
          data: {
            saleNumber: await generateSaleNumber(tx),
            customerId: ticket.customerId,
            repairTicketId: ticket.id,
            createdById: req.user.id,
            subtotal: costToCustomer,
            total: costToCustomer,
            amountPaid,
            depositApplied,
            creditAmount: owed,
            change: 0,
            paymentMethod,
            status: owed > 0 ? 'CREDIT' : 'COMPLETED',
            notes: depositApplied > 0 ? `Deposit ${depositApplied} deducted, due at delivery ${amountDue}` : null,
            items: {
              create: [{
                description: `Repair: ${ticket.deviceBrand} ${ticket.deviceModel}`,
                quantity: 1,
                unitCost: repairCost,
                unitPrice: costToCustomer,
                subtotal: costToCustomer
              }]
            }
          }
        })

        // Auto-create debt entry for whatever is still owed after the deposit
        if (owed > 0 && ticket.customerId) {
          await tx.debtEntry.create({
            data: {
              customerId: ticket.customerId,
              saleId: newSale.id,
              repairTicketId: ticket.id,
              type: 'REPAIR_CREDIT',
              totalAmount: owed,
              paidAmount: 0,
              remaining: owed,
              status: 'OPEN'
            }
          })
        }
      }

      return tx.repairTicket.update({
        where: { id: req.params.id },
        data,
        include: { customer: true, sale: true }
      })
    })
    if (status === 'CANCELLED') audit(req, 'ticket_cancel', ticket.ticketNumber, { device: `${ticket.deviceBrand} ${ticket.deviceModel}` })
    res.json({ ticket: updated })
  } catch (err) {
    logger.error('Transition error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// ── Parts taken from stock ─────────────────────────────────────────────
// Thrown inside a transaction to roll it back and answer with a 400
class PartError extends Error {}

async function partsResponse(db, ticketId) {
  const [parts, ticket] = await Promise.all([
    db.repairPart.findMany({ where: { repairTicketId: ticketId }, include: { inventoryItem: true }, orderBy: { createdAt: 'asc' } }),
    db.repairTicket.findUnique({ where: { id: ticketId }, select: { partsCost: true, ticketNumber: true } })
  ])
  return { parts, partsCost: ticket?.partsCost ?? 0, ticketNumber: ticket?.ticketNumber }
}

// GET /api/tickets/:id/parts
router.get('/:id/parts', async (req, res) => {
  try {
    res.json(await partsResponse(prisma, req.params.id))
  } catch (err) {
    logger.error('List ticket parts error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// POST /api/tickets/:id/parts — { inventoryItemId, quantity }: take parts from stock
router.post('/:id/parts', async (req, res) => {
  try {
    const quantity = parseInt(req.body.quantity) || 1
    if (!req.body.inventoryItemId || quantity <= 0) return res.status(400).json({ error: 'Choose a part and a positive quantity' })

    await prisma.$transaction(async (tx) => {
      const ticket = await tx.repairTicket.findUnique({ where: { id: req.params.id }, include: { sale: true } })
      if (!ticket) throw new PartError('Ticket not found')
      if (ticket.sale || ['DELIVERED', 'CANCELLED'].includes(ticket.status)) throw new PartError('Parts cannot be added to a closed or invoiced ticket')

      const item = await tx.inventoryItem.findUnique({ where: { id: req.body.inventoryItemId } })
      if (!item || !item.isActive) throw new PartError('Part not found')
      if (item.quantity < quantity) throw new PartError(`Not enough stock for ${item.name} (available: ${item.quantity})`)

      const unitCost = parseFloat(item.buyPrice)
      await tx.inventoryItem.update({ where: { id: item.id }, data: { quantity: { decrement: quantity } } })
      await tx.repairPart.create({ data: { repairTicketId: ticket.id, inventoryItemId: item.id, quantity, unitCost } })
      await tx.repairTicket.update({ where: { id: ticket.id }, data: { partsCost: parseFloat(ticket.partsCost || 0) + unitCost * quantity } })
    })

    res.status(201).json(await partsResponse(prisma, req.params.id))
  } catch (err) {
    if (err instanceof PartError) return res.status(400).json({ error: err.message })
    logger.error('Add ticket part error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// DELETE /api/tickets/:id/parts/:partId — put the part back in stock
router.delete('/:id/parts/:partId', async (req, res) => {
  try {
    await prisma.$transaction(async (tx) => {
      const part = await tx.repairPart.findUnique({ where: { id: req.params.partId }, include: { repairTicket: { include: { sale: true } } } })
      if (!part || part.repairTicketId !== req.params.id) throw new PartError('Part not found on this ticket')
      if (part.repairTicket.sale) throw new PartError('Parts cannot be removed after the ticket is invoiced')

      await tx.inventoryItem.update({ where: { id: part.inventoryItemId }, data: { quantity: { increment: part.quantity } } })
      await tx.repairPart.delete({ where: { id: part.id } })
      const newCost = parseFloat(part.repairTicket.partsCost || 0) - parseFloat(part.unitCost) * part.quantity
      await tx.repairTicket.update({ where: { id: part.repairTicketId }, data: { partsCost: Math.max(0, newCost) } })
    })

    res.json(await partsResponse(prisma, req.params.id))
  } catch (err) {
    if (err instanceof PartError) return res.status(400).json({ error: err.message })
    logger.error('Remove ticket part error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

export default router
