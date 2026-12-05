import { Router } from 'express'
import prisma from '../lib/prisma.js'
import { requireAuth, requirePerm } from '../middleware/auth.js'
import logger from '../lib/logger.js'
import { audit } from '../lib/activity.js'

const router = Router()
router.use(requireAuth)
router.use(requirePerm('suppliers'))

// GET /api/suppliers
router.get('/', async (req, res) => {
  try {
    const { search } = req.query
    const where = { isActive: true }
    if (search) {
      where.OR = [
        { name: { contains: search } },
        { phone: { contains: search } }
      ]
    }
    const suppliers = await prisma.supplier.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        _count: { select: { purchaseOrders: true } },
        supplierDebts: { where: { status: { not: 'SETTLED' } }, select: { remaining: true } }
      }
    })
    // owed = what the store still has to pay this supplier
    res.json({ suppliers: suppliers.map(({ supplierDebts, ...s }) => ({ ...s, owed: supplierDebts.reduce((t, d) => t + parseFloat(d.remaining), 0) })) })
  } catch (err) {
    logger.error('List suppliers error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// GET /api/suppliers/:id
router.get('/:id', async (req, res) => {
  try {
    const supplier = await prisma.supplier.findUnique({
      where: { id: req.params.id },
      include: {
        purchaseOrders: { orderBy: { orderedAt: 'desc' }, include: { supplierDebt: true, items: { include: { inventoryItem: true } } } },
        supplierDebts: { orderBy: { createdAt: 'desc' }, include: { payments: true, purchaseOrder: true } }
      }
    })
    if (!supplier) return res.status(404).json({ error: 'Supplier not found' })
    res.json({ supplier })
  } catch (err) {
    logger.error('Get supplier error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// POST /api/suppliers
router.post('/', async (req, res) => {
  try {
    const { name, phone, address, notes, nif, rc } = req.body
    if (!name) return res.status(400).json({ error: 'Name is required' })
    const supplier = await prisma.supplier.create({ data: { name, phone: phone || null, address: address || null, notes: notes || null, nif: nif || null, rc: rc || null } })
    res.status(201).json({ supplier })
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' })
  }
})

// PUT /api/suppliers/:id
router.put('/:id', async (req, res) => {
  try {
    const { name, phone, address, notes, nif, rc } = req.body
    const data = {}
    if (name !== undefined) {
      if (!name.trim()) return res.status(400).json({ error: 'Name is required' })
      data.name = name.trim()
    }
    if (phone !== undefined) data.phone = phone || null
    if (address !== undefined) data.address = address || null
    if (notes !== undefined) data.notes = notes || null
    if (nif !== undefined) data.nif = nif || null
    if (rc !== undefined) data.rc = rc || null
    const supplier = await prisma.supplier.update({ where: { id: req.params.id }, data })
    res.json({ supplier })
  } catch (err) {
    res.status(500).json({ error: 'Internal server error' })
  }
})

// DELETE /api/suppliers/:id — gone if he has no history; with orders he is only hidden (the history stays right)
router.delete('/:id', async (req, res) => {
  try {
    const supplier = await prisma.supplier.findUnique({
      where: { id: req.params.id },
      include: { _count: { select: { purchaseOrders: true, supplierDebts: true } }, supplierDebts: { where: { status: { not: 'SETTLED' } }, select: { remaining: true } } }
    })
    if (!supplier) return res.status(404).json({ error: 'Supplier not found' })
    if (supplier.supplierDebts.some(d => parseFloat(d.remaining) > 0)) return res.status(400).json({ error: 'OWED' })
    const archived = !!(supplier._count.purchaseOrders || supplier._count.supplierDebts)
    if (archived) await prisma.supplier.update({ where: { id: supplier.id }, data: { isActive: false } })
    else await prisma.supplier.delete({ where: { id: supplier.id } })
    audit(req, 'supplier_delete', supplier.name, { archived })
    res.json(archived ? { success: true, archived: true } : { success: true })
  } catch (err) {
    logger.error('Delete supplier error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

export default router
