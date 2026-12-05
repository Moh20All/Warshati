// Amounts in words for the A4 invoice (Arabic, French, English).
import { importProject, createChecker } from './helpers/setup.mjs'

const { check, finish } = createChecker()
const { amountInWords: w } = await importProject('src/renderer/src/lib/words.js')

check('ar: the sample invoice amount', w(130900, 'ar'), 'مائة وثلاثون ألفاً وتسعمائة دينار جزائري لا غير')
check('fr: the sample invoice amount', w(130900, 'fr'), 'cent trente mille neuf cents dinars algériens seulement')
check('en: the sample invoice amount', w(130900, 'en'), 'One hundred thirty thousand nine hundred Algerian dinars only')

check('fr: 80 takes its s, 81 does not', [w(80, 'fr'), w(81, 'fr')].join('|'), 'quatre-vingts dinars algériens seulement|quatre-vingt-un dinars algériens seulement')
check('fr: 71 and 91', [w(71, 'fr'), w(91, 'fr')].join('|'), 'soixante et onze dinars algériens seulement|quatre-vingt-onze dinars algériens seulement')
check('fr: 200 000 has no s on cent, 200 has', [w(200000, 'fr'), w(200, 'fr')].join('|'), 'deux cent mille dinars algériens seulement|deux cents dinars algériens seulement')
check('fr: 1 000 and 2 500 000', [w(1000, 'fr'), w(2500000, 'fr')].join('|'), 'mille dinars algériens seulement|deux millions cinq cent mille dinars algériens seulement')
check('fr: one dinar is singular', w(1, 'fr'), 'un dinar algérien seulement')

check('ar: 2 000 and 3 000', [w(2000, 'ar'), w(3000, 'ar')].join('|'), 'ألفان دينار جزائري لا غير|ثلاثة آلاف دينار جزائري لا غير')
check('ar: 11 000 and 100 000', [w(11000, 'ar'), w(100000, 'ar')].join('|'), 'أحد عشر ألفاً دينار جزائري لا غير|مائة ألف دينار جزائري لا غير')
check('ar: 25 is units then tens', w(25, 'ar'), 'خمسة وعشرون دينار جزائري لا غير')
check('ar: 1 500 000', w(1500000, 'ar'), 'مليون وخمسمائة ألف دينار جزائري لا غير')

check('en: 21 and 1 000 000', [w(21, 'en'), w(1000000, 'en')].join('|'), 'Twenty-one Algerian dinars only|One million Algerian dinars only')
check('zero in the three languages', [w(0, 'ar'), w(0, 'fr'), w(0, 'en')].join('|'), 'صفر دينار جزائري لا غير|zéro dinars algériens seulement|Zero Algerian dinars only')
check('cents are rounded to the dinar', w(99.6, 'en'), 'One hundred Algerian dinars only')
check('another currency keeps its code', w(5, 'en', 'EUR'), 'Five EUR only')
check('an unknown language falls back to English', w(5, 'de'), 'Five Algerian dinars only')

finish()
