import { Router } from 'express'
import prisma from '../lib/prisma.js'
import { requireAuth, requireRole } from '../middleware/auth.js'
import logger from '../lib/logger.js'

const router = Router()

// GET /api/store/status — public, used by first-run check
router.get('/status', async (_req, res) => {
    try {
        const storeCount = await prisma.store.count()
        res.json({ needsSetup: storeCount === 0 })
    } catch (err) {
        logger.error('[Raw Prisma Error in /api/store/status]:', err)
        res.status(500).json({ error: 'Internal server error' })
    }
})

// GET /api/store — requires auth
router.get('/', requireAuth, async (_req, res) => {
    try {
        const store = await prisma.store.findFirst()
        if (!store) {
            return res.status(404).json({ error: 'Store not configured' })
        }
        res.json({ store })
    } catch (err) {
        logger.error('Get store error:', err)
        res.status(500).json({ error: 'Internal server error' })
    }
})

// PUT /api/store — OWNER only
router.put('/', requireAuth, requireRole('OWNER'), async (req, res) => {
    try {
        const store = await prisma.store.findFirst()
        if (!store) {
            return res.status(404).json({ error: 'Store not configured' })
        }

        const { name, phone, address, currency, warrantyDays, logoPath } = req.body
        const data = {}
        if (name !== undefined) data.name = name
        if (phone !== undefined) data.phone = phone
        if (address !== undefined) data.address = address
        if (currency !== undefined) data.currency = currency
        if (warrantyDays !== undefined) data.warrantyDays = parseInt(warrantyDays)
        // Logo: an image as a data URL (shrunk by the app), or empty to remove it
        if (logoPath !== undefined) {
            if (logoPath && (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(logoPath) || logoPath.length > 400000)) {
                return res.status(400).json({ error: 'The logo must be a PNG, JPEG or WebP image under 300 KB' })
            }
            data.logoPath = logoPath || null
        }
        for (const k of ['featCheckIn', 'featDeliveryReceipt', 'featQuickCash', 'featDrawerFloat', 'featRepairmen']) {
            if (req.body[k] !== undefined) data[k] = !!req.body[k]
        }
        // Legal numbers printed on A4 invoices
        for (const k of ['nif', 'nis', 'rc', 'ai']) {
            if (req.body[k] !== undefined) data[k] = String(req.body[k] || '').trim().slice(0, 40) || null
        }
        // Optional taxes on A4 invoices (empty or 0 = off)
        const pct = (v) => Math.min(100, Math.max(0, parseFloat(v) || 0))
        if (req.body.vatRate !== undefined) data.vatRate = pct(req.body.vatRate)
        if (req.body.stampRate !== undefined) data.stampRate = pct(req.body.stampRate)
        for (const k of ['stampMin', 'stampMax']) {
            if (req.body[k] !== undefined) data[k] = Math.max(0, parseInt(req.body[k]) || 0)
        }
        if (req.body.invoicePlace !== undefined) data.invoicePlace = String(req.body.invoicePlace || '').trim().slice(0, 60) || null
        if (req.body.drawerFloat !== undefined) data.drawerFloat = Math.max(0, parseInt(req.body.drawerFloat) || 0)

        const updated = await prisma.store.update({
            where: { id: store.id },
            data
        })

        res.json({ store: updated })
    } catch (err) {
        logger.error('Update store error:', err)
        res.status(500).json({ error: 'Internal server error' })
    }
})

export default router
