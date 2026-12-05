// The A4 invoice: legal numbers, client or supplier, paid in full or what is left.
import { importProject, createChecker } from './helpers/setup.mjs'

const { check, finish } = createChecker()
const { saleInvoiceHtml, purchaseInvoiceHtml, stampDuty } = await importProject('src/renderer/src/lib/a4.js')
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

// ── Optional VAT and stamp duty (Settings → Store), amount in words ──
const taxed = { ...base, lang: 'fr', store: { ...base.store, currency: 'DZD', vatRate: 19, stampRate: 1, stampMin: 5, stampMax: 2500, invoicePlace: 'Alger' } }
const big = { saleNumber: 'INV-9', createdAt: '2026-12-05', subtotal: 130900, discountAmount: 0, tradeInCredit: 0, total: 130900, amountPaid: 130900, status: 'COMPLETED', paymentMethod: 'CASH',
  customer: { name: 'Amel' }, items: [{ description: 'Printer', quantity: 1, unitPrice: 130900, subtotal: 130900 }] }
html = saleInvoiceHtml({ ...taxed, sale: big })
check('VAT on: total without VAT 110 000 and VAT 20 900', html.includes('110,000') && html.includes('20,900') && html.includes('invoice.total_ttc'), true)
check('...lines are shown without VAT too', (html.match(/110,000/g) || []).length >= 3, true)
check('...total with VAT stays what was paid', html.includes('130,900'), true)
check('stamp on a cash payment: 1% = 1 309', html.includes('invoice.stamp') && html.includes('1,309') && html.includes('invoice.net'), true)
check('amount in words in the page language, stamp included', html.includes('cent trente-deux mille deux cent neuf') || html.includes('cent trente deux mille deux cent neuf'), true)
check('place of issue is printed', html.includes('invoice.issued_in') && html.includes('Alger'), true)
check('no stamp when paid by card', saleInvoiceHtml({ ...taxed, sale: { ...big, paymentMethod: 'CARD' } }).includes('invoice.stamp'), false)
check('no stamp on a debt', saleInvoiceHtml({ ...taxed, sale: { ...big, status: 'CREDIT', debtEntry: { remaining: 100 } } }).includes('invoice.stamp'), false)
check('no VAT lines without a rate', saleInvoiceHtml({ ...base, sale: big }).includes('invoice.total_ttc'), false)
check('stamp ceiling and floor', [stampDuty({ stampRate: 1, stampMin: 5, stampMax: 2500 }, 1000000), stampDuty({ stampRate: 1, stampMin: 5, stampMax: 2500 }, 100), stampDuty({ stampRate: 0 }, 5000), stampDuty({ stampRate: 1.5 }, 1000)].join('|'), '2500|5|0|15')
check('purchase invoices show VAT too', purchaseInvoiceHtml({ ...taxed, order }).includes('invoice.vat'), true)

finish()