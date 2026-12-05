// A4 invoices: a sale (customer) or a purchase (supplier). Black on white, with the shop's logo and legal numbers,
// optional VAT and stamp duty (Settings → Store), the amount in words, and paid in full or what is left to pay.
// Printed through usePrint(…, 'invoice'), which always opens the system print dialog (an A4 printer, or "save as PDF").
import { printLogo } from './printKit.js'
import { amountInWords } from './words.js'

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const num = (v) => Number(v || 0)
const fmt = (v) => num(v).toLocaleString(undefined, { maximumFractionDigits: 2 })

/** "NIF: 1234 · RC: 5678": only the numbers that were filled in */
function legalLine(t, who, keys) {
  return keys.filter(k => who?.[k]).map(k => `${esc(t(`invoice.${k}`))}: <bdi dir="ltr" class="p-mono">${esc(who[k])}</bdi>`).join(' &nbsp;·&nbsp; ')
}

/** Stamp duty on a cash payment: the rate of the total, between the minimum and the ceiling (0 = none), rounded up */
export function stampDuty(store, total) {
  const rate = num(store?.stampRate)
  if (!(rate > 0) || !(total > 0)) return 0
  let duty = Math.ceil(total * rate / 100)
  if (num(store?.stampMin) > 0) duty = Math.max(duty, num(store.stampMin))
  if (num(store?.stampMax) > 0) duty = Math.min(duty, num(store.stampMax))
  return duty
}

/**
 * One A4 page. lines: [{ name, detail?, qty, price, amount }] (tax included, as typed in the shop);
 * party: { label, name, phone, address, nif, rc }; remaining > 0 prints "to pay", otherwise "paid in full".
 * With a VAT rate in the settings the lines and totals are shown without VAT, then VAT, then the total with VAT.
 * extras: { discount, tradeIn } taken off the lines; cashPaid: the stamp duty applies; method: label of how it is paid.
 */
export function a4Html({ t, dir, lang, store, cur, title, number, date, party, lines, total, extras = {}, cashPaid = false, method, remaining, notes }) {
  const money = (v) => `${fmt(v)} ${esc(cur)}`
  const vat = num(store?.vatRate)
  const k = vat > 0 ? 1 + vat / 100 : 1 // tax-included → without VAT: divide by k
  const subtotal = lines.reduce((s, l) => s + num(l.amount), 0)
  const stamp = cashPaid ? stampDuty(store, total) : 0
  const net = total + stamp

  const rows = []
  const hasExtras = num(extras.discount) > 0 || num(extras.tradeIn) > 0
  if (vat > 0 || hasExtras) rows.push({ label: t(vat > 0 ? 'invoice.subtotal_ht' : 'invoice.subtotal'), value: subtotal / k })
  if (num(extras.discount) > 0) rows.push({ label: t('invoice.discount'), value: -num(extras.discount) / k })
  if (num(extras.tradeIn) > 0) rows.push({ label: t('invoice.trade_in'), value: -num(extras.tradeIn) / k })
  if (vat > 0) {
    rows.push({ label: t('invoice.total_ht'), value: total / k, bold: true })
    rows.push({ label: t('invoice.vat', { rate: vat }), value: total - total / k })
    rows.push({ label: t('invoice.total_ttc'), value: total, strong: true })
  } else {
    rows.push({ label: t('invoice.total'), value: total, strong: true })
  }
  if (stamp > 0) {
    rows.push({ label: t('invoice.stamp'), value: stamp })
    rows.push({ label: t('invoice.net'), value: net, strong: true })
  }
  if (remaining > 0) rows.push({ label: t('invoice.paid'), value: total - remaining })

  const legal = legalLine(t, store, ['nif', 'nis', 'rc', 'ai'])
  const partyLegal = legalLine(t, party, ['nif', 'rc'])
  const logo = printLogo(store)
  const cell = 'border:1px solid #000; padding:5px 7px;'
  const head = `${cell} background:#eee; font-weight:700; text-align:start;`
  const unitHead = t(vat > 0 ? 'invoice.unit_price_ht' : 'invoice.unit_price')
  const amountHead = t(vat > 0 ? 'invoice.amount_ht' : 'invoice.amount')
  const issued = `${store?.invoicePlace ? `${esc(t('invoice.issued_in', { place: store.invoicePlace }))} · ` : ''}${esc(t('invoice.date'))}: ${esc(new Date(date || Date.now()).toLocaleDateString())}`
  return `<div dir="${dir}" style="box-sizing:border-box; width:100%; padding:10mm 12mm; font-size:12px; line-height:1.4;">
    <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:16px;">
      <div style="display:flex; gap:10px; align-items:flex-start; min-width:0;">
        ${logo.replace('style="object-fit:contain"', 'style="object-fit:contain; width:64px; height:64px; margin:0; flex-shrink:0;"')}
        <div style="min-width:0;">
          <div style="font-size:18px; font-weight:700; text-transform:uppercase;">${esc(store?.name || 'Warshati')}</div>
          ${store?.address ? `<div>${esc(store.address)}</div>` : ''}
          ${store?.phone ? `<div><bdi dir="ltr">${esc(store.phone)}</bdi></div>` : ''}
          ${legal ? `<div style="margin-top:3px; font-size:11px; line-height:1.6;">${legal}</div>` : ''}
        </div>
      </div>
      <div style="text-align:end; flex-shrink:0;">
        <div style="font-size:20px; font-weight:700; text-transform:uppercase;">${esc(title)}</div>
        <div class="p-mono" style="font-size:15px; font-weight:700;">${esc(number)}</div>
        <div>${issued}</div>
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
        <th style="${head} width:120px; text-align:end;">${esc(unitHead)}</th>
        <th style="${head} width:130px; text-align:end;">${esc(amountHead)}</th>
      </tr></thead>
      <tbody>
        ${lines.map((l, i) => `<tr>
          <td style="${cell} text-align:center;">${i + 1}</td>
          <td style="${cell}">${esc(l.name)}${l.detail ? `<div style="font-size:10px;">${esc(l.detail)}</div>` : ''}</td>
          <td style="${cell} text-align:center;">${esc(l.qty)}</td>
          <td style="${cell} text-align:end;">${money(num(l.price) / k)}</td>
          <td style="${cell} text-align:end;">${money(num(l.amount) / k)}</td>
        </tr>`).join('')}
      </tbody>
    </table>

    <div style="display:flex; justify-content:flex-end; margin-top:10px;">
      <table style="border-collapse:collapse; min-width:280px;">
        ${rows.map(r => `<tr><td style="padding:3px 8px;${r.strong ? ' font-weight:700; font-size:14px; border-top:2px solid #000;' : r.bold ? ' font-weight:700;' : ''}">${esc(r.label)}</td><td style="padding:3px 8px; text-align:end;${r.strong ? ' font-weight:700; font-size:14px; border-top:2px solid #000;' : r.bold ? ' font-weight:700;' : ''}">${money(r.value)}</td></tr>`).join('')}
      </table>
    </div>

    <div style="margin-top:12px;">
      <div style="font-size:11px;">${esc(t('invoice.words_intro'))}:</div>
      <div style="font-weight:700;">${esc(amountInWords(net, (lang || 'en').slice(0, 2), store?.currency || 'DZD'))}</div>
    </div>
    ${method ? `<div style="margin-top:6px;">${esc(t('invoice.payment_method'))}: <b>${esc(method)}</b></div>` : ''}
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
export function saleInvoiceHtml({ t, dir, lang, store, cur, sale }) {
  const debt = sale.debtEntry
  const remaining = sale.status === 'REFUNDED' ? 0 : Math.max(0, debt ? num(debt.remaining) : 0)
  const c = sale.customer
  return a4Html({
    t, dir, lang, store, cur, title: t('invoice.title_sale'), number: sale.saleNumber, date: sale.createdAt,
    party: { label: t('invoice.customer'), name: c?.name || t('invoice.walk_in'), phone: c?.phone, address: c?.address, nif: c?.nif, signature: t('invoice.signature_customer') },
    lines: (sale.items || []).map(i => ({
      name: i.description || i.inventoryItem?.name || '', qty: i.quantity, price: i.unitPrice, amount: i.subtotal,
      detail: i.warrantyDays > 0 ? t('invoice.warranty_days', { days: i.warrantyDays }) : ''
    })),
    total: num(sale.total), extras: { discount: sale.discountAmount, tradeIn: sale.tradeInCredit },
    cashPaid: sale.paymentMethod === 'CASH' && remaining === 0,
    method: sale.paymentMethod ? t(`sales.payment_methods.${sale.paymentMethod}`, { defaultValue: sale.paymentMethod }) : '',
    remaining, notes: sale.notes
  })
}

/** Invoice of a purchase (the shop buys): paid in full, or what the shop still owes the supplier */
export function purchaseInvoiceHtml({ t, dir, lang, store, cur, order, supplier }) {
  const remaining = Math.max(0, order.supplierDebt ? num(order.supplierDebt.remaining) : 0)
  const s = supplier || order.supplier
  return a4Html({
    t, dir, lang, store, cur, title: t('invoice.title_purchase'), number: order.orderNumber, date: order.orderedAt,
    party: { label: t('invoice.supplier'), name: s?.name || '', phone: s?.phone, address: s?.address, nif: s?.nif, rc: s?.rc, signature: t('invoice.signature_supplier') },
    lines: (order.items || []).map(i => ({ name: i.inventoryItem?.name || '', qty: i.quantity, price: i.unitCost, amount: i.subtotal })),
    total: num(order.totalAmount), remaining, notes: order.notes
  })
}
