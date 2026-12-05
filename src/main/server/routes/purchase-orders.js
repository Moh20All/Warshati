import { Router } from 'express'
import prisma from '../lib/prisma.js'
import { requireAuth, requirePerm } from '../middleware/auth.js'
import { can } from '../lib/permissions.js'
import logger from '../lib/logger.js'
import { nextOrderNumber, nextItemRef } from '../lib/numbering.js'

const router = Router()
router.use(requireAuth)
router.use(requirePerm('suppliers'))

// Generate PO number: PO-YYYY-NNNN (pass the transaction client when inside one)
async function generatePONumber(db = prisma) {
  return nextOrderNumber(db)
}

// Types of item a purchase may create on the spot
const NEW_ITEM_TYPES = ['PART', 'ACCESSORY', 'PHONE_NEW', 'PHONE_USED']

/** A typed supplier name that already exists (any case) is used as it is, otherwise he is created now */
async function findOrCreateSupplier(db, s) {
  const name = String(s.name).trim()
  const known = (await db.supplier.findMany({ select: { id: true, name: true, isActive: true } })).find(x => x.name.trim().toLowerCase() === name.toLowerCase())
  if (known) return db.supplier.update({ where: { id: known.id }, data: { isActive: true } })
  return db.supplier.create({
    data: { name, phone: s.phone || null, address: s.address || null, nif: s.nif || null, rc: s.rc || null }
  })
}

// GET /api/purchase-orders
router.get('/', async (req, res) => {
  try {
    const { search } = req.query
    const where = {}
    if (search) {
      where.OR = [
        { orderNumber: { contains: search } },
        { supplier: { name: { contains: search } } }
      ]
    }
    const orders = await prisma.purchaseOrder.findMany({
      where,
      include: { supplier: true, supplierDebt: true, items: { include: { inventoryItem: true } } },
      orderBy: { orderedAt: 'desc' }
    })
    res.json({ orders })
  } catch (err) {
    logger.error('List POs error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// Thrown inside a transaction to roll it back and answer with a 400
class OrderError extends Error {}

// POST /api/purchase-orders — one purchase, one window:
// { supplierId | supplier: { name, phone, address, nif, rc } (created when he does not exist yet),
//   lines: [{ inventoryItemId | newItem: { type, name, sellPrice, brand?, model? }, quantity, unitCost }],
//   paidAmount (what is paid now: all, part, or nothing; the rest is a debt to the supplier), notes }
// The older { paymentMethod: 'CASH' | 'CREDIT' } still works when paidAmount is not sent.
router.post('/', async (req, res) => {
  try {
    const { supplierId, supplier: newSupplier, lines, paymentMethod, notes } = req.body
    if ((!supplierId && !String(newSupplier?.name || '').trim()) || !Array.isArray(lines) || lines.length === 0) {
      return res.status(400).json({ error: 'Supplier and at least one item are required' })
    }
    const priced = (v) => v !== null && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0
    for (const l of lines) {
      if ((!l.inventoryItemId && !String(l.newItem?.name || '').trim()) || !Number.isInteger(l.quantity) || l.quantity <= 0 || !priced(l.unitCost)) {
        return res.status(400).json({ error: 'Each line needs an item, a positive quantity and a unit cost' })
      }
      if (l.newItem && (!NEW_ITEM_TYPES.includes(l.newItem.type) || !priced(l.newItem.sellPrice))) {
        return res.status(400).json({ error: 'A new item needs a type and a sell price' })
      }
    }
    if (lines.some(l => l.newItem) && !can(req.user, 'inventory_edit')) {
      return res.status(403).json({ error: 'Insufficient permissions' })
    }

    const total = lines.reduce((sum, l) => sum + l.quantity * parseFloat(l.unitCost), 0)
    const asked = req.body.paidAmount !== undefined ? parseFloat(req.body.paidAmount) : (paymentMethod === 'CASH' ? total : 0)
    if (!(asked >= 0)) return res.status(400).json({ error: 'The amount paid cannot be negative' })
    const paid = Math.min(asked, total)

    // Supplier, order, stock increase, payment and debt are saved together or not at all
    const po = await prisma.$transaction(async (tx) => {
      const supplierRow = supplierId
        ? await tx.supplier.findUnique({ where: { id: supplierId } })
        : await findOrCreateSupplier(tx, newSupplier)
      if (!supplierRow) throw new OrderError('Supplier not found')

      // New items are stocked at zero here: the order below adds what was bought
      const resolved = []
      for (const l of lines) {
        let itemId = l.inventoryItemId
        if (!itemId) {
          const n = l.newItem
          const made = await tx.inventoryItem.create({
            data: {
              type: n.type, name: String(n.name).trim(), sku: await nextItemRef(tx),
              brand: n.brand || null, model: n.model || null, quantity: 0,
              buyPrice: parseFloat(l.unitCost), sellPrice: parseFloat(n.sellPrice)
            }
          })
          itemId = made.id
        }
        resolved.push({ ...l, inventoryItemId: itemId, unitCost: parseFloat(l.unitCost) })
      }

      const orderNumber = await generatePONumber(tx)
      const created = await tx.purchaseOrder.create({
        data: {
          orderNumber, supplierId: supplierRow.id,
          totalAmount: total,
          paidAmount: paid,
          paymentStatus: paid >= total ? 'PAID' : paid > 0 ? 'PARTIAL' : 'UNPAID',
          notes: notes || null,
          receivedAt: new Date(),
          items: {
            create: resolved.map(l => ({
              inventoryItemId: l.inventoryItemId,
              quantity: l.quantity,
              unitCost: l.unitCost,
              subtotal: l.quantity * l.unitCost
            }))
          }
        }
      })

      for (const line of resolved) {
        await tx.inventoryItem.update({
          where: { id: line.inventoryItemId },
          data: { quantity: { increment: line.quantity }, buyPrice: line.unitCost }
        })
      }

      if (paid >= total) {
        // Paid in full: cash out today
        if (total > 0) {
          await tx.expense.create({
            data: { category: 'SUPPLIER_RESTOCK', description: `Purchase Order: ${orderNumber}`, amount: total, supplierId: supplierRow.id, createdById: req.user.id }
          })
        }
      } else {
        // Owed (all or the rest): a debt to the supplier; what was paid now is its first payment
        const debt = await tx.supplierDebt.create({
          data: {
            supplierId: supplierRow.id, purchaseOrderId: created.id,
            totalAmount: total, paidAmount: paid, remaining: total - paid, status: paid > 0 ? 'PARTIAL' : 'OPEN'
          }
        })
        if (paid > 0) await tx.supplierDebtPayment.create({ data: { supplierDebtId: debt.id, amount: paid } })
      }

      return tx.purchaseOrder.findUnique({
        where: { id: created.id },
        include: { supplier: true, supplierDebt: true, items: { include: { inventoryItem: true } } }
      })
    })

    res.status(201).json({ order: po })
  } catch (err) {
    if (err instanceof OrderError) return res.status(400).json({ error: err.message })
    logger.error('Create PO error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

export default router
