// The A4 invoice: legal numbers, client or supplier, paid in full or what is left.
import { importProject, createChecker } from './helpers/setup.mjs'

const { check, finish } = createChecker()
const { saleInvoiceHtml, purchaseInvoiceHtml } = await importProject('src/renderer/src/lib/a4.js')
const dict = { 'invoice.nif': 'NIF', 'invoice.nis': 'NIS', 'invoice.rc': 'RC', 'invoice.ai': 'AI', 'invoice.paid_full': 'Paid in full', 'invoice.remaining': 'Left to pay', 'invoice.walk_in': 'Walk-in customer' }
const t = (k, v) => (dict[k] ?? k) + (v ? JSON.stringify(v) : '')
const base = { t, dir: 'ltr', cur: 'DZD', store: { name: 'Shop <1>', address: 'Rue 1', phone: '0550', nif: '0012345', rc: '16/00-1', nis: '', ai: null, logoPath: 'data:image/png;base64,AAAA' } }

const sale = { saleNumber: 'INV-1', createdAt: '2026-11-01', subtotal: 9000, discountAmount: 500, tradeInCredit: 0, total: 8500, amountPaid: 8500, status: 'COMPLETED',
  customer: { name: 'Ali', phone: '0551', address: 'Oran', nif: '99' }, items: [{ description: 'Screen', quantity: 2, unitPrice: 4500, subtotal: 9000, warrantyDays: 30 }] }
let html = saleInvoiceHtml({ ...base, sale })
check('shop name is escaped', html.includes('Shop &lt;1&gt;'), true)
check('store legal numbers printed, empty ones skipped', html.includes('NIF') && html.includes('0012345') && html.includes('RC') && !html.includes('NIS:') && !html.includes('AI:'), true)
check('shop logo printed', html.includes('data:image/png;base64,AAAA'), true)
check('client details and NIF', html.includes('Ali') && html.includes('Oran') && html.includes('99'), true)
check('lines, discount and total', html.includes('Screen') && html.includes('8,500') && html.includes('invoice.discount'), true)
check('fully paid says so', html.includes('Paid in full') && !html.includes('Left to pay'), true)

html = saleInvoiceHtml({ ...base, sale: { ...sale, status: 'CREDIT', amountPaid: 1500, debtEntry: { remaining: 7000 } } })
check('part paid: what is left to pay', html.includes('Left to pay') && html.includes('7,000') && !html.includes('Paid in full'), true)
check('...and what was paid', html.includes('1,500'), true)
check('a refunded invoice owes nothing', saleInvoiceHtml({ ...base, sale: { ...sale, status: 'REFUNDED', debtEntry: { remaining: 7000 } } }).includes('Paid in full'), true)
check('walk-in sale has a name', saleInvoiceHtml({ ...base, sale: { ...sale, customer: null } }).includes('Walk-in customer'), true)

const order = { orderNumber: 'PO-1', orderedAt: '2026-11-02', totalAmount: 10000, supplier: { name: 'Gamma', phone: '0661', nif: 'N77', rc: 'R77' }, supplierDebt: { remaining: 6000 },
  items: [{ inventoryItem: { name: 'Screen A' }, quantity: 2, unitCost: 5000, subtotal: 10000 }] }
html = purchaseInvoiceHtml({ ...base, order })
check('purchase: supplier with NIF and RC', html.includes('Gamma') && html.includes('N77') && html.includes('R77'), true)
check('purchase: left to pay the supplier', html.includes('Left to pay') && html.includes('6,000'), true)
check('purchase: paid in full without debt', purchaseInvoiceHtml({ ...base, order: { ...order, supplierDebt: null } }).includes('Paid in full'), true)

finish()
