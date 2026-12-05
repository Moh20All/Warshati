// An amount in words for the A4 invoice ("مائة وثلاثون ألفاً وتسعمائة دينار جزائري لا غير").
// Whole units only: the invoice rounds to the dinar. Arabic, French and English.

const CURRENCY = {
  DZD: { ar: 'دينار جزائري', fr: (n) => (n === 1 ? 'dinar algérien' : 'dinars algériens'), en: (n) => (n === 1 ? 'Algerian dinar' : 'Algerian dinars') }
}
const ONLY = { ar: 'لا غير', fr: 'seulement', en: 'only' }
const ZERO = { ar: 'صفر', fr: 'zéro', en: 'zero' }

// ── English ──
const EN_UNITS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const EN_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const EN_SCALES = ['', 'thousand', 'million', 'billion']
function en999(n) {
  const out = []
  if (n >= 100) { out.push(`${EN_UNITS[Math.floor(n / 100)]} hundred`); n %= 100 }
  if (n >= 20) { out.push(EN_TENS[Math.floor(n / 10)] + (n % 10 ? `-${EN_UNITS[n % 10]}` : '')) } else if (n) out.push(EN_UNITS[n])
  return out.join(' ')
}
function english(n) {
  const parts = []
  for (let i = 0; n > 0; i++, n = Math.floor(n / 1000)) {
    const g = n % 1000
    if (g) parts.unshift(`${en999(g)}${EN_SCALES[i] ? ` ${EN_SCALES[i]}` : ''}`)
  }
  return parts.join(' ')
}

// ── French ──
const FR_UNITS = ['', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf']
const FR_TENS = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante']
/** below 100; `last` = nothing follows, so "quatre-vingts" takes its s */
function fr99(n, last) {
  if (n < 20) return FR_UNITS[n]
  const t = Math.floor(n / 10), u = n % 10
  if (t <= 6) return FR_TENS[t] + (u === 1 ? ' et un' : u ? `-${FR_UNITS[u]}` : '')
  if (t === 7) return `soixante${u === 1 ? ' et ' : '-'}${FR_UNITS[10 + u]}`
  if (t === 8) return u ? `quatre-vingt-${FR_UNITS[u]}` : `quatre-vingt${last ? 's' : ''}`
  return `quatre-vingt-${FR_UNITS[10 + u]}`
}
function fr999(n, last) {
  const h = Math.floor(n / 100), r = n % 100
  const out = []
  if (h) out.push(h === 1 ? 'cent' : `${FR_UNITS[h]} cent${r === 0 && last ? 's' : ''}`)
  if (r) out.push(fr99(r, last))
  return out.join(' ')
}
function french(n) {
  const parts = []
  const groups = []
  for (let m = n; m > 0; m = Math.floor(m / 1000)) groups.push(m % 1000)
  const scales = ['', 'mille', 'million', 'milliard']
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i]
    if (!g) continue
    if (i === 0) parts.push(fr999(g, true))
    else if (i === 1) parts.push(g === 1 ? 'mille' : `${fr999(g, false)} mille`)
    else parts.push(`${fr999(g, false)} ${scales[i]}${g > 1 ? 's' : ''}`)
  }
  return parts.join(' ')
}

// ── Arabic (the counted noun, the dinar, is masculine) ──
const AR_UNITS = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر']
const AR_TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون']
const AR_HUNDREDS = ['', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة']
const AR_SCALES = [null, ['ألف', 'ألفان', 'آلاف', 'ألفاً'], ['مليون', 'مليونان', 'ملايين', 'مليوناً'], ['مليار', 'ملياران', 'مليارات', 'ملياراً']]
function ar99(n) {
  if (n < 20) return AR_UNITS[n]
  const u = n % 10
  return u ? `${AR_UNITS[u]} و${AR_TENS[Math.floor(n / 10)]}` : AR_TENS[Math.floor(n / 10)]
}
function ar999(n) {
  const h = Math.floor(n / 100), r = n % 100
  const out = []
  if (h) out.push(AR_HUNDREDS[h])
  if (r) out.push(ar99(r))
  return out.join(' و')
}
function arabic(n) {
  const groups = []
  for (let m = n; m > 0; m = Math.floor(m / 1000)) groups.push(m % 1000)
  const parts = []
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i]
    if (!g) continue
    if (i === 0) { parts.push(ar999(g)); continue }
    const [one, two, few, many] = AR_SCALES[i]
    // The noun follows the last two digits of the group: 3-10 plural, 11-99 singular with tanween, else singular
    const r = g % 100
    parts.push(g === 1 ? one : g === 2 ? two : r >= 3 && r <= 10 ? `${ar999(g)} ${few}` : r >= 11 ? `${ar999(g)} ${many}` : `${ar999(g)} ${one}`)
  }
  return parts.join(' و')
}

/** amountInWords(130900, 'ar', 'DZD') → "مائة وثلاثون ألفاً وتسعمائة دينار جزائري لا غير" */
export function amountInWords(amount, lang = 'en', currency = 'DZD') {
  const n = Math.round(Math.abs(Number(amount) || 0))
  const l = ['ar', 'fr', 'en'].includes(lang) ? lang : 'en'
  const words = n === 0 ? ZERO[l] : { ar: arabic, fr: french, en: english }[l](n)
  const cur = CURRENCY[currency]
  const name = cur ? (typeof cur[l] === 'function' ? cur[l](n) : cur[l]) : currency
  const text = `${words} ${name} ${ONLY[l]}`
  return l === 'en' ? text.charAt(0).toUpperCase() + text.slice(1) : text
}
