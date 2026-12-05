// Legal numbers, buying from a supplier in one window (supplier and items created on the spot, part payment),
// and correcting a sale after it was made. Figures are worked out by hand in the comments.
import { prepareEnv, startServer, setupOwner, createChecker } from './helpers/setup.mjs'

prepareEnv()
const { call, close } = await startServer()
const { check, finish } = createChecker()

try {
  const { o } = await setupOwner(call)
  const stock = async (id) => (await o('GET', `/inventory/${id}`)).data.item

  // ── Legal numbers ──
  let r = await o('PUT', '/store', { nif: ' 0012345 ', nis: 'N-9', rc: '16/00-1234', ai: '' })
  check('store keeps its legal numbers (trimmed)', r.data.store?.nif, '0012345')
  check('...an empty one is cleared', r.data.store?.ai, null)
  r = await o('PUT', '/store', { vatRate: '19', stampRate: 1, stampMin: '5', stampMax: 2500, invoicePlace: ' Alger ' })
  check('VAT and stamp settings are kept', r.data.store?.vatRate === 19 && r.data.store?.stampRate === 1 && r.data.store?.stampMin === 5 && r.data.store?.stampMax === 2500, true)
  check('...with the place of issue (trimmed)', r.data.store?.invoicePlace, 'Alger')
  r = await o('PUT', '/store', { vatRate: 500, stampMin: -3, stampRate: '' })
  check('...a rate above 100 is capped, a negative amount is 0, empty means off', r.data.store?.vatRate === 100 && r.data.store?.stampMin === 0 && r.data.store?.stampRate === 0, true)
  await o('PUT', '/store', { vatRate: 0 })
  r = await o('POST', '/customers', { name: 'Ali', phone: '0550000001', address: 'Rue 1, Oran', nif: '99887' })
  check('customer has an address and a NIF', r.data.customer?.address === 'Rue 1, Oran' && r.data.customer?.nif === '99887', true)
  const ali = r.data.customer
  r = await o('PUT', `/customers/${ali.id}`, { nif: '' })
  check('customer NIF can be cleared', r.data.customer?.nif, null)

  // ── Buying: supplier and item created in the same window ──
  r = await o('POST', '/purchase-orders', {
    supplier: { name: '  Gamma Parts ', phone: '0661000000', nif: 'N77', rc: 'R77' },
    lines: [{ newItem: { type: 'PART', name: 'Screen A', sellPrice: 9000 }, quantity: 2, unitCost: 5000 }],
    paidAmount: 4000
  })
  check('purchase with a new supplier and a new item', r.status, 201)
  const po = r.data.order
  check('total 2 x 5000', Number(po.totalAmount), 10000)
  check('supplier created with his legal numbers', po.supplier.name === 'Gamma Parts' && po.supplier.nif === 'N77' && po.supplier.rc === 'R77', true)
  check('part paid: status PARTIAL', po.paymentStatus, 'PARTIAL')
  check('...the rest is a debt (6000)', Number(po.supplierDebt?.remaining), 6000)
  check('...with the 4000 as its first payment', Number(po.supplierDebt?.paidAmount), 4000)
  const created = (await o('GET', '/inventory')).data.items.find(i => i.name === 'Screen A')
  check('new item stocked: 2 pieces', created?.quantity, 2)
  check('...cost 5000, sell 9000', Number(created?.buyPrice) === 5000 && Number(created?.sellPrice) === 9000, true)
  check('...with an automatic ref', !!created?.sku, true)

  r = await o('POST', '/purchase-orders', { supplier: { name: 'gamma parts' }, lines: [{ inventoryItemId: created.id, quantity: 3, unitCost: 5200 }], paymentMethod: 'CASH' })
  check('same supplier typed again (any case) is reused', r.data.order?.supplierId, po.supplierId)
  check('...cash: paid in full, no debt', r.data.order?.supplierDebt, null)
  check('...stock 2 + 3', (await stock(created.id)).quantity, 5)
  check('only one supplier exists', (await o('GET', '/suppliers')).data.suppliers.length, 1)

  r = await o('POST', '/purchase-orders', { supplierId: po.supplierId, lines: [{ inventoryItemId: created.id, quantity: 1, unitCost: 100 }], paidAmount: 99999 })
  check('paying more than the total counts as paid in full', r.data.order?.paymentStatus, 'PAID')
  check('...no debt', r.data.order?.supplierDebt, null)
  check('negative payment refused', (await o('POST', '/purchase-orders', { supplierId: po.supplierId, lines: [{ inventoryItemId: created.id, quantity: 1, unitCost: 100 }], paidAmount: -1 })).status, 400)
  check('a new item needs a sell price', (await o('POST', '/purchase-orders', { supplierId: po.supplierId, lines: [{ newItem: { type: 'PART', name: 'X' }, quantity: 1, unitCost: 100 }] })).status, 400)
  check('no supplier at all refused', (await o('POST', '/purchase-orders', { lines: [{ inventoryItemId: created.id, quantity: 1, unitCost: 100 }] })).status, 400)
  check('empty unit cost refused', (await o('POST', '/purchase-orders', { supplierId: po.supplierId, lines: [{ inventoryItemId: created.id, quantity: 1, unitCost: '' }] })).status, 400)

  r = await o('POST', `/supplier-debts/${po.supplierDebt.id}/payment`, { amount: 6000 })
  check('the rest is paid later: debt settled', r.data.debt?.status, 'SETTLED')
  const orders = (await o('GET', `/suppliers/${po.supplierId}`)).data.supplier.purchaseOrders
  const same = orders.find(x => x.id === po.id)
  check('the order shows PAID and carries its debt for the invoice', same?.paymentStatus === 'PAID' && Number(same?.supplierDebt?.remaining) === 0, true)

  // A user with only Suppliers cannot create stock items from the window
  await o('POST', '/users', { name: 'Buyer', email: 'b@t.local', password: 'pw123456', role: 'STAFF', permissions: ['suppliers'] })
  const buyer = (await call(null, 'POST', '/auth/login', { email: 'b@t.local', password: 'pw123456' })).data.token
  r = await call(buyer, 'POST', '/purchase-orders', { supplierId: po.supplierId, lines: [{ newItem: { type: 'PART', name: 'Y', sellPrice: 1 }, quantity: 1, unitCost: 1 }] })
  check('a new item needs the stock permission', r.status, 403)
  r = await call(buyer, 'POST', '/purchase-orders', { supplierId: po.supplierId, lines: [{ inventoryItemId: created.id, quantity: 1, unitCost: 1 }], paidAmount: 1 })
  check('...an existing item is fine', r.status, 201)

  // ── Correcting a sale ──
  const item = (await o('POST', '/inventory', { type: 'ACCESSORY', name: 'Charger', buyPrice: 1000, sellPrice: 4000, quantity: 10, recordExpense: false })).data.item
  const other = (await o('POST', '/inventory', { type: 'ACCESSORY', name: 'Cable', buyPrice: 200, sellPrice: 800, quantity: 4, recordExpense: false })).data.item
  const line = (it, q, p) => ({ inventoryItemId: it.id, name: it.name, unitPrice: p, unitCost: 0, quantity: q })
  const preview = async () => (await o('GET', '/daily-close/preview')).data

  // Walk-in sale of 1 charger, paid 4000
  let sale = (await o('POST', '/sales', { items: [line(item, 1, 4000)], paymentMethod: 'CASH', amountPaid: 4000 })).data.sale
  check('stock after the sale', (await stock(item.id)).quantity, 9)
  r = await o('PUT', `/sales/${sale.id}`, { items: [line(item, 2, 4000)] })
  check('dearer invoice, nobody to owe it: needs a customer or the money now', r.status, 400)
  r = await o('PUT', `/sales/${sale.id}`, { items: [line(item, 2, 4000)], payNow: 4000 })
  check('...paid now: accepted', r.status, 200)
  check('total 8000, paid 8000', Number(r.data.sale.total) === 8000 && Number(r.data.sale.amountPaid) === 8000, true)
  check('stock follows (10 - 2)', (await stock(item.id)).quantity, 8)
  check('nothing owed', r.data.sale.debtEntry, null)

  // Swap the charger for a cable, cheaper: cash goes back (same day)
  r = await o('PUT', `/sales/${sale.id}`, { items: [line(other, 1, 800)] })
  check('swap for a cheaper item', r.status, 200)
  check('total 800, 7200 given back', Number(r.data.sale.total) === 800 && r.data.giveBack === 7200, true)
  check('old item back on the shelf (10)', (await stock(item.id)).quantity, 10)
  check('new item taken (4 - 1)', (await stock(other.id)).quantity, 3)
  check('the cost of the line is the item\'s buy price', Number(r.data.sale.items[0].unitCost), 200)
  check('today\'s cash sales = 800 (the 4000 sale was rewritten)', (await preview()).cashSales, 800)

  // Customer who paid part: a dearer invoice grows the debt
  const buyerC = (await o('POST', '/customers', { name: 'Walid', phone: '0770000009' })).data.customer
  sale = (await o('POST', '/sales', { customerId: buyerC.id, items: [line(item, 1, 4000)], paymentMethod: 'SPLIT', amountPaid: 1500 })).data.sale
  r = await o('PUT', `/sales/${sale.id}`, { items: [line(item, 1, 6000)] })
  check('price raised 4000 → 6000', r.status, 200)
  check('debt grows to 4500 (6000 - 1500 paid)', Number(r.data.sale.debtEntry?.remaining), 4500)
  check('sale stays on credit', r.data.sale.status, 'CREDIT')
  const debtId = r.data.sale.debtEntry.id
  await o('POST', `/debts/${debtId}/payment`, { amount: 1000 })
  r = await o('PUT', `/sales/${sale.id}`, { items: [line(item, 1, 3000)] })
  check('lowered to 3000: 1500 paid at the till + 1000 on the debt, 500 still owed', Number(r.data.sale.debtEntry?.remaining), 500)
  r = await o('PUT', `/sales/${sale.id}`, { items: [line(item, 1, 2000)] })
  check('lowered to 2000: till money drops to 1000 (2000 - 1000 debt paid), 500 given back', r.data.giveBack, 500)
  check('...nothing left owed, debt closed', r.data.sale.debtEntry?.status === 'SETTLED' && Number(r.data.sale.debtEntry?.remaining) === 0, true)
  check('...sale is complete', r.data.sale.status, 'COMPLETED')
  r = await o('PUT', `/sales/${sale.id}`, { items: [line(item, 1, 900)] })
  check('lowered below what the debt payments already covered is refused', r.status, 400)

  // Customer change, notes, discount
  sale = (await o('POST', '/sales', { items: [line(item, 1, 4000)], paymentMethod: 'CASH', amountPaid: 4000 })).data.sale
  r = await o('PUT', `/sales/${sale.id}`, { items: [line(item, 1, 4000)], customerId: ali.id, notes: 'wrong name before', discount: 500 })
  check('customer, notes and discount are corrected', r.data.sale.customerId === ali.id && r.data.sale.notes === 'wrong name before' && Number(r.data.sale.discountAmount) === 500, true)
  check('...total 3500', Number(r.data.sale.total), 3500)

  check('not enough stock is refused and changes nothing', (await o('PUT', `/sales/${sale.id}`, { items: [line(item, 999, 10)] })).status, 400)
  check('...stock unchanged', (await stock(item.id)).quantity, 8)
  check('an empty invoice is refused', (await o('PUT', `/sales/${sale.id}`, { items: [] })).status, 400)

  // Refunded and repair invoices are not corrected here
  await o('POST', `/sales/${sale.id}/refund`, { reason: 'test' })
  check('a refunded invoice cannot be changed', (await o('PUT', `/sales/${sale.id}`, { items: [line(item, 1, 4000)] })).status, 400)
  const ticket = (await o('POST', '/tickets', { customerName: 'Rep', customerPhone: '0551111111', deviceBrand: 'Samsung', deviceModel: 'A54', issueDesc: 'screen' })).data.ticket
  await o('POST', `/tickets/${ticket.id}/transition`, { status: 'DONE', finalCost: 5000 })
  const delivered = (await o('POST', `/tickets/${ticket.id}/transition`, { status: 'DELIVERED', paymentMethod: 'CASH' })).data.ticket
  const repairSale = (await o('GET', '/sales')).data.sales.find(s => s.repairTicketId === ticket.id)
  check('a repair invoice cannot be changed here', (await o('PUT', `/sales/${repairSale.id}`, { items: [line(item, 1, 4000)] })).status, 400)
  check('(the ticket was delivered)', delivered.status, 'DELIVERED')

  // The price of an invoiced repair can still be corrected: the invoice and the debt follow
  const salesOf = async () => (await o('GET', '/sales')).data.sales.find(s => s.repairTicketId === ticket.id)
  r = await o('PUT', `/tickets/${ticket.id}`, { finalCost: 6000 })
  check('repair price raised after the invoice', r.status, 200)
  let rs = await salesOf()
  check('...invoice total 6000, line 6000', Number(rs.total) === 6000 && Number(rs.items[0].unitPrice) === 6000, true)
  check('...the extra 1000 is a repair debt', Number(rs.debtEntry?.remaining) === 1000 && rs.debtEntry?.type === 'REPAIR_CREDIT' && rs.status === 'CREDIT', true)
  check('...the ticket price follows', Number((await o('GET', `/tickets/${ticket.id}`)).data.ticket.finalCost), 6000)
  r = await o('PUT', `/tickets/${ticket.id}`, { finalCost: 4000 })
  check('lowered to 4000 the same day: accepted', r.status, 200)
  rs = await salesOf()
  check('...invoice 4000, paid 4000, debt closed', Number(rs.total) === 4000 && Number(rs.amountPaid) === 4000 && rs.debtEntry?.status === 'SETTLED' && rs.status === 'COMPLETED', true)
  check('repair price emptied is ignored (the invoice keeps its price)', (await o('PUT', `/tickets/${ticket.id}`, { finalCost: '' })).status, 200)
  check('...price still 4000', Number((await salesOf()).total), 4000)
  check('a user without Corrections cannot reprice an invoiced repair', (await call(buyer, 'PUT', `/tickets/${ticket.id}`, { finalCost: 100 })).status, 403)

  // Who may do it, and the log
  await o('POST', '/users', { name: 'Clerk', email: 'c@t.local', password: 'pw123456', role: 'STAFF' })
  const clerk = (await call(null, 'POST', '/auth/login', { email: 'c@t.local', password: 'pw123456' })).data.token
  sale = (await o('POST', '/sales', { items: [line(item, 1, 4000)], paymentMethod: 'CASH', amountPaid: 4000 })).data.sale
  check('staff without Corrections cannot change an invoice', (await call(clerk, 'PUT', `/sales/${sale.id}`, { items: [line(item, 1, 3900)] })).status, 403)
  await o('PUT', `/sales/${sale.id}`, { items: [line(item, 1, 3900)] })
  const entry = (await o('GET', '/activity?action=sale_edit')).data.entries[0]
  check('the correction is in the activity log with old and new total', entry?.label === sale.saleNumber && JSON.stringify(entry?.details?.total) === '[4000,3900]', true)
} finally {
  await close()
}
finish()
