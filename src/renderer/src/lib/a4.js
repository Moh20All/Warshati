// A4 invoices: a sale (customer) or a purchase (supplier). Black on white, with the shop's logo and legal numbers.
// Printed through usePrint(…, 'invoice'), which always opens the system print dialog (an A4 printer, or "save as PDF").
import { printLogo } from './printKit.js'

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const num = (v) => Number(v || 0)

/** "NIF: 1234 · RC: 5678": only the numbers that were filled in */
function legalLine(t, who, keys) {
  return keys.filter(k => who?.[k]).map(k => `${esc(t(`invoice.${k}`))}: <bdi dir="ltr" class="p-mono">${esc(who[k])}</bdi>`).join(' &nbsp;·&nbsp; ')
}

/**
 * One A4 page. lines: [{ name, detail?, qty, price, amount }]; totals: [{ label, value, strong? }];
 * party: { label, name, phone, address, nif, rc }; remaining > 0 prints "to pay", otherwise "paid in full".
 */
export function a4Html({ t, dir, store, cur, title, number, date, party, lines, totals, remaining, notes }) {
  const money = (v) => `${num(v).toLocaleString()} ${esc(cur)}`
  const legal = legalLine(t, store, ['nif', 'nis', 'rc', 'ai'])
  const partyLegal = legalLine(t, party, ['nif', 'rc'])
  const logo = printLogo(store)
  const cell = 'border:1px solid #000; padding:5px 7px;'
  const head = `${cell} background:#eee; font-weight:700; text-align:start;`
  return `<div dir="${dir}" style="box-sizing:border-box; width:100%; padding:10mm 12mm; font-size:12px; line-height:1.4;">
    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:16px;">
      <div style="display:flex; gap:10px; align-items:flex-start; min-width:0;">
        ${logo.replace('style="object-fit:contain"', 'style="object-fit:contain; width:64px; height:64px; margin:0; flex-shrink:0;"')}
        <div style="min-width:0;">
          <div style="font-size:18px; font-weight:700; text-transform:uppercase;">${esc(store?.name || 'Warshati')}</div>
          ${store?.address ? `<div>${esc(store.address)}</div>` : ''}
          ${store?.phone ? `<div><bdi dir="ltr">${esc(store.phone)}</bdi></div>` : ''}
          ${legal ? `<div style="margin-top:3px; font-size:11px;">${legal}</div>` : ''}
        </div>
      </div>
      <div style="text-align:end; flex-shrink:0;">
        <div style="font-size:20px; font-weight:700; text-transform:uppercase;">${esc(title)}</div>
        <div class="p-mono" style="font-size:15px; font-weight:700;">${esc(number)}</div>
        <div>${esc(t('invoice.date'))}: ${esc(new Date(date || Date.now()).toLocaleDateString())}</div>
      </div>
    </div>

    <div style="border:1px solid #000; padding:7px 9px; margin:14px 0;">
      <div style="font-weight:700;">${esc(party.label)}: ${esc(party.name)}</div>
      ${party.phone ? `<div>${esc(t('invoice.phone'))}: <bdi dir="ltr">${esc(party.phone)}</bdi></div>` : ''}
      ${party.address ? `<div>${esc(t('invoice.address'))}: ${esc(party.address)}</div>` : ''}
      ${partyLegal ? `<div style="font-size:11px;">${partyLegal}</div>` : ''}
    </div>

    <table style="width:100%; border-collapse:collapse;">
      <thead><tr>
        <th style="${head} width:34px;">#</th>
        <th style="${head}">${esc(t('invoice.item'))}</th>
        <th style="${head} width:60px; text-align:center;">${esc(t('invoice.qty'))}</th>
        <th style="${head} width:110px; text-align:end;">${esc(t('invoice.unit_price'))}</th>
        <th style="${head} width:120px; text-align:end;">${esc(t('invoice.amount'))}</th>
      </tr></thead>
      <tbody>
        ${lines.map((l, i) => `<tr>
          <td style="${cell} text-align:center;">${i + 1}</td>
          <td style="${cell}">${esc(l.name)}${l.detail ? `<div style="font-size:10px;">${esc(l.detail)}</div>` : ''}</td>
          <td style="${cell} text-align:center;">${esc(l.qty)}</td>
          <td style="${cell} text-align:end;">${money(l.price)}</td>
          <td style="${cell} text-align:end;">${money(l.amount)}</td>
        </tr>`).join('')}
      </tbody>
    </table>

    <div style="display:flex; justify-content:flex-end; margin-top:10px;">
      <table style="border-collapse:collapse; min-width:260px;">
        ${totals.map(r => `<tr><td style="padding:3px 8px;${r.strong ? ' font-weight:700; font-size:14px; border-top:2px solid #000;' : ''}">${esc(r.label)}</td><td style="padding:3px 8px; text-align:end;${r.strong ? ' font-weight:700; font-size:14px; border-top:2px solid #000;' : ''}">${money(r.value)}</td></tr>`).join('')}
      </table>
    </div>

    <div style="margin-top:10px; font-weight:700; font-size:14px; border:2px solid #000; display:inline-block; padding:4px 12px;">
      ${esc(remaining > 0 ? `${t('invoice.remaining')}: ${money(remaining)}` : t('invoice.paid_full'))}
    </div>
    ${notes ? `<div style="margin-top:10px;">${esc(t('invoice.notes'))}: ${esc(notes)}</div>` : ''}

    <div style="display:flex; justify-content:space-between; gap:40px; margin-top:44px;">
      <div style="flex:1; border-top:1px solid #000; padding-top:4px; text-align:center;">${esc(t('invoice.signature_store'))}</div>
      <div style="flex:1; border-top:1px solid #000; padding-top:4px; text-align:center;">${esc(party.signature)}</div>
    </div>
    <p style="text-align:center; font-size:10px; margin-top:18px;">${esc(t('sales.receipt.footer'))}</p>
  </div>`
}

/** Invoice of a sale (the shop sells): paid in full, or what the customer still owes */
export function saleInvoiceHtml({ t, dir, store, cur, sale }) {
  const debt = sale.debtEntry
  const remaining = sale.status === 'REFUNDED' ? 0 : Math.max(0, debt ? num(debt.remaining) : 0)
  const totals = [{ label: t('invoice.subtotal'), value: sale.subtotal }]
  if (num(sale.discountAmount) > 0) totals.push({ label: t('invoice.discount'), value: -num(sale.discountAmount) })
  if (num(sale.tradeInCredit) > 0) totals.push({ label: t('invoice.trade_in'), value: -num(sale.tradeInCredit) })
  totals.push({ label: t('invoice.total'), value: sale.total, strong: true })
  if (remaining > 0) totals.push({ label: t('invoice.paid'), value: num(sale.total) - remaining })
  const c = sale.customer
  return a4Html({
    t, dir, store, cur, title: t('invoice.title_sale'), number: sale.saleNumber, date: sale.createdAt,
    party: { label: t('invoice.customer'), name: c?.name || t('invoice.walk_in'), phone: c?.phone, address: c?.address, nif: c?.nif, signature: t('invoice.signature_customer') },
    lines: (sale.items || []).map(i => ({
      name: i.description || i.inventoryItem?.name || '', qty: i.quantity, price: i.unitPrice, amount: i.subtotal,
      detail: i.warrantyDays > 0 ? t('invoice.warranty_days', { days: i.warrantyDays }) : ''
    })),
    totals, remaining, notes: sale.notes
  })
}

/** Invoice of a purchase (the shop buys): paid in full, or what the shop still owes the supplier */
export function purchaseInvoiceHtml({ t, dir, store, cur, order, supplier }) {
  const remaining = Math.max(0, order.supplierDebt ? num(order.supplierDebt.remaining) : 0)
  const totals = [{ label: t('invoice.total'), value: order.totalAmount, strong: true }]
  if (remaining > 0) totals.push({ label: t('invoice.paid'), value: num(order.totalAmount) - remaining })
  const s = supplier || order.supplier
  return a4Html({
    t, dir, store, cur, title: t('invoice.title_purchase'), number: order.orderNumber, date: order.orderedAt,
    party: { label: t('invoice.supplier'), name: s?.name || '', phone: s?.phone, address: s?.address, nif: s?.nif, rc: s?.rc, signature: t('invoice.signature_supplier') },
    lines: (order.items || []).map(i => ({ name: i.inventoryItem?.name || '', qty: i.quantity, price: i.unitCost, amount: i.subtotal })),
    totals, remaining, notes: order.notes
  })
}
