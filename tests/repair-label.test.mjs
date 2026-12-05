// The repair sticker: the problem has to fit, also on the small 50 × 25 label.
import { importProject, createChecker } from './helpers/setup.mjs'

const { check, finish } = createChecker()
const { repairLabelHtml } = await importProject('src/renderer/src/lib/repairLabel.js')

const ticket = { ticketNumber: 'TKT-2026-0001', receivedAt: '2026-11-01', customer: { name: 'Ali', phone: '0550000001' }, deviceBrand: 'Samsung', deviceModel: 'A54', issueDesc: 'Screen cracked, no touch on the left side' }
const opts = { shop: 'My Shop', showShop: true, showPhone: true, showIssue: true }
const barHeight = (html) => parseFloat(/<svg[^>]*height="([\d.]+)mm"/.exec(html)?.[1] || /height:\s*([\d.]+)mm/.exec(html.slice(html.indexOf('<svg')))?.[1])

const small = repairLabelHtml(ticket, { size: '50x25', ...opts })
check('50x25 shows the problem', small.includes('Screen cracked'), true)
check('...on two lines', small.includes('-webkit-line-clamp:2'), true)
check('...the shop name leaves room for it', small.includes('rl-shop'), false)
check('...the barcode keeps at least 8 mm', barHeight(small) >= 8, true)

const noIssue = repairLabelHtml(ticket, { size: '50x25', ...opts, showIssue: false })
check('without the problem the shop name is back', noIssue.includes('rl-shop') && !noIssue.includes('rl-issue'), true)

const tall = repairLabelHtml(ticket, { size: '50x40', ...opts })
check('a taller label has the shop name and the problem', tall.includes('rl-shop') && tall.includes('rl-issue'), true)

const tight = repairLabelHtml(ticket, { size: '40x20', ...opts })
check('40x20: one line of problem, barcode still drawn', tight.includes('-webkit-line-clamp:1') && barHeight(tight) >= 4, true)

check('text is escaped', repairLabelHtml({ ...ticket, issueDesc: '<b>x</b>' }, { size: '50x25', ...opts }).includes('&lt;b&gt;'), true)
check('an empty problem prints no empty box', repairLabelHtml({ ...ticket, issueDesc: '  ' }, { size: '50x25', ...opts }).includes('rl-issue'), false)

finish()
