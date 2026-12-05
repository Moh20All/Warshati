import { Router } from 'express'
import prisma from '../lib/prisma.js'
import { requireAuth, requirePerm } from '../middleware/auth.js'
import { can, ownRepairsOnly, MY_REPAIRS } from '../lib/permissions.js'
import logger from '../lib/logger.js'

const router = Router()
router.use(requireAuth)

// GET /api/customers — list with search (also used by Debt Ledger picker)
router.get('/', requirePerm('customers', 'debts'), async (req, res) => {
  try {
    const { search } = req.query
    const where = {}
    if (search) {
      where.OR = [
        { name: { contains: search } },
        { phone: { contains: search } },
        { email: { contains: search } }
      ]
    }
    const full = can(req.user, 'customers')
    const customers = await prisma.customer.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      ...(full
        ? {
            include: {
              _count: {
                select: {
                  ...(can(req.user, 'tickets', MY_REPAIRS) ? { repairTickets: ownRepairsOnly(req.user) ? { where: { repairmanId: req.user.repairmanId } } : true } : {}),
                  ...(can(req.user, 'invoices') ? { sales: true } : {}),
                  ...(can(req.user, 'debts') ? { debtLedger: { where: { status: { not: 'SETTLED' } } } } : {}),
                  ...(can(req.user, 'tradeins') ? { tradeIns: true } : {})
                }
              }
            }
          }
        : { select: { id: true, name: true, phone: true } })
    })
    res.json({ customers })
  } catch (err) {
    logger.error('List customers error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// GET /api/customers/:id — single customer with only the relations this user's tabs allow
router.get('/:id', requirePerm('customers'), async (req, res) => {
  try {
    const seeTickets = can(req.user, 'tickets', MY_REPAIRS)
    const seeInvoices = can(req.user, 'invoices')
    const seeDebts = can(req.user, 'debts')
    const seeTradeIns = can(req.user, 'tradeins')

    const customer = await prisma.customer.findUnique({
      where: { id: req.params.id },
      include: {
        ...(seeTickets ? {
          repairTickets: {
            ...(ownRepairsOnly(req.user) ? { where: { repairmanId: req.user.repairmanId } } : {}),
            orderBy: { receivedAt: 'desc' }
          }
        } : {}),
        ...(seeInvoices ? {
          sales: { orderBy: { createdAt: 'desc' }, include: { items: { include: { inventoryItem: true } } } }
        } : {}),
        ...(seeDebts ? {
          debtLedger: { orderBy: { createdAt: 'desc' }, include: { payments: true } }
        } : {}),
        ...(seeTradeIns ? {
          tradeIns: { orderBy: { createdAt: 'desc' } }
        } : {})
      }
    })
    if (!customer) return res.status(404).json({ error: 'Customer not found' })
    res.json({ customer })
  } catch (err) {
    logger.error('Get customer error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// GET /api/customers/lookup/:phone — quick phone lookup (POS, forms)
router.get('/lookup/:phone', requirePerm('customers', 'pos', 'tickets', 'checkins', 'tradeins', 'debts'), async (req, res) => {
  try {
    const customer = await prisma.customer.findFirst({
      where: { phone: req.params.phone },
      select: { id: true, name: true, phone: true }
    })
    res.json({ customer: customer || null })
  } catch (err) {
    logger.error('Lookup error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// POST /api/customers
router.post('/', requirePerm('customers', 'pos', 'tickets', 'checkins', 'tradeins'), async (req, res) => {
  try {
    const { name, phone, email, notes, address, nif } = req.body
    if (!name) {
      return res.status(400).json({ error: 'Name is required' })
    }
    const cleanPhone = String(phone || '').trim() || null
    // If phone provided, check for duplicates
    if (cleanPhone) {
      const existing = await prisma.customer.findFirst({ where: { phone: cleanPhone } })
      if (existing) {
        return res.status(400).json({ error: 'Phone number already exists' })
      }
    }
    const customer = await prisma.customer.create({
      data: { name, phone: cleanPhone, email: email || null, notes: notes || null, address: address || null, nif: nif || null }
    })
    res.status(201).json({ customer })
  } catch (err) {
    logger.error('Create customer error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// PUT /api/customers/:id
router.put('/:id', requirePerm('customers'), async (req, res) => {
  try {
    const { name, phone, email, notes, address, nif } = req.body
    const data = {}
    if (name !== undefined) data.name = name
    if (phone !== undefined) {
      const cleanPhone = String(phone || '').trim() || null
      if (cleanPhone) {
        const existing = await prisma.customer.findFirst({ where: { phone: cleanPhone, id: { not: req.params.id } } })
        if (existing) return res.status(400).json({ error: 'Phone number already exists' })
      }
      data.phone = cleanPhone
    }
    if (email !== undefined) data.email = email || null
    if (notes !== undefined) data.notes = notes || null
    if (address !== undefined) data.address = address || null
    if (nif !== undefined) data.nif = nif || null

    const customer = await prisma.customer.update({
      where: { id: req.params.id },
      data
    })
    res.json({ customer })
  } catch (err) {
    logger.error('Update customer error:', err)
    res.status(500).json({ error: 'Internal server error' })
  }
})

// DELETE /api/customers/:id
router.delete('/:id', requirePerm('customers'), requirePerm('corrections'), async (req, res) => {
  try {
    await prisma.customer.delete({ where: { id: req.params.id } })
    res.json({ success: true })
  } catch (err) {
    logger.error('Delete customer error:', err)
    res.status(500).json({ error: 'Cannot delete customer with linked records' })
  }
})

export default router
