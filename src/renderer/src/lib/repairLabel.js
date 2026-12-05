// Adhesive sticker for a repaired device (see components/RepairLabelModal.jsx). Sizes in mm.
import { code128Svg, ticketBarcode } from './barcode.js'

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const LINE = 2.9 // mm per text line
const ISSUE_LINE = 2.5 // mm per line of the problem (smaller type, it may wrap)
const MIN_BARCODE = 8 // mm: lower than this a scanner struggles

/**
 * Ticket number + barcode, client, device and the problem. The problem always fits, even on 50 × 25: it takes
 * two lines when the barcode keeps 8 mm, else one. The shop name comes from 30 mm (from 25 mm without the problem).
 */
export function repairLabelHtml(ticket, { size, shop, showShop, showPhone, showIssue }) {
  const [w, h] = size.split('x').map(Number)
  const issueOn = !!(showIssue && String(ticket.issueDesc || '').trim())
  const shopOn = showShop && (h >= 30 || (h >= 25 && !issueOn))
  const lines = [
    shopOn && `<div class="rl-shop">${esc(shop)}</div>`,
    `<div class="rl-top"><span class="p-mono rl-num">${esc(ticket.ticketNumber)}</span>${w >= 40 ? `<span>${new Date(ticket.receivedAt || Date.now()).toLocaleDateString()}</span>` : ''}</div>`,
    'BARCODE',
    `<div class="rl-line" dir="auto"><b>${esc(ticket.customer?.name)}</b>${showPhone && ticket.customer?.phone ? ` · <bdi dir="ltr">${esc(ticket.customer.phone)}</bdi>` : ''}</div>`,
    `<div class="rl-line" dir="auto">${esc(`${ticket.deviceBrand} ${ticket.deviceModel}`)}</div>`,
  ].filter(Boolean)
  const room = h - 2.4 - (lines.length - 1) * LINE // for the barcode and the problem
  const issueLines = !issueOn ? 0 : room - 2 * ISSUE_LINE >= MIN_BARCODE ? 2 : 1
  const barH = Math.max(4, room - issueLines * ISSUE_LINE)
  const issue = issueOn ? `<div class="rl-issue" dir="auto" style="-webkit-line-clamp:${issueLines}; height:${issueLines * ISSUE_LINE}mm">${esc(String(ticket.issueDesc).trim())}</div>` : ''
  return `<div class="rl" style="width:${w}mm;height:${h}mm">`
    + lines.map(l => (l === 'BARCODE' ? code128Svg(ticketBarcode(ticket.ticketNumber), { width: `${w - 4}mm`, height: `${barH}mm` }) : l)).join('')
    + issue
    + '</div>'
}

export const REPAIR_LABEL_CSS = `<style>
  .rl { box-sizing: border-box; padding: 1.2mm 2mm; display: flex; flex-direction: column; justify-content: space-between; overflow: hidden; break-after: page; page-break-after: always; background: #fff; color: #000; }
  .rl:last-child { break-after: auto; page-break-after: auto; }
  .rl > svg { align-self: center; }
  .rl-shop { font-size: 6pt; font-weight: 700; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .rl-top { display: flex; justify-content: space-between; gap: 1mm; font-size: 6.5pt; white-space: nowrap; }
  .rl-num { font-size: 7.5pt; font-weight: 700; }
  .rl-issue { font-size: 5.8pt; line-height: ${ISSUE_LINE}mm; display: -webkit-box; -webkit-box-orient: vertical; overflow: hidden; word-break: break-word; }
  .rl-line { font-size: 6.5pt; line-height: ${LINE}mm; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
</style>`
