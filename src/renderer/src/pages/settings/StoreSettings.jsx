import { DEFAULT_WARRANTY_DAYS } from '../../lib/warranty'
import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Store, Save, Printer, ToggleRight, Wrench, Upload, Image as ImageIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import api from '../../lib/api'
import { printHeader } from '../../lib/printKit'
import { useToast } from '../../components/ui/Toast'
import Button from '../../components/ui/Button'
import Input from '../../components/ui/Input'
import markTile from '../../assets/brand/mark-trace-tile.svg'

const FEATURES = ['featCheckIn', 'featDeliveryReceipt', 'featQuickCash', 'featDrawerFloat', 'featRepairmen']

export default function StoreSettings() {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const toast = useToast()
  // Printer settings (stored in localStorage)
  const [printers, setPrinters] = useState([])
  const [selectedPrinter, setSelectedPrinter] = useState(localStorage.getItem('warshati_printer') || '')
  const [receiptWidth, setReceiptWidth] = useState(localStorage.getItem('warshati_receipt_width') || '80mm')
  const [ticketWidth, setTicketWidth] = useState(localStorage.getItem('warshati_ticket_width') || '80mm')
  const [reportWidth, setReportWidth] = useState(localStorage.getItem('warshati_report_width') || 'A4')
  const [printArea, setPrintArea] = useState(localStorage.getItem('warshati_print_area') || '') // '' = 72 mm (80 mm paper) / 48 mm (58 mm)
  const [showDialog, setShowDialog] = useState(localStorage.getItem('warshati_show_print_dialog') === 'true')
  const [testingPrint, setTestingPrint] = useState(false)
  const [form, setForm] = useState({ name: '', phone: '', address: '', nif: '', nis: '', rc: '', ai: '', vatRate: '', stampRate: '', stampMin: '', stampMax: '', invoicePlace: '', currency: 'DZD', warrantyDays: DEFAULT_WARRANTY_DAYS, drawerFloat: 0 })

  const { data: store } = useQuery({
    queryKey: ['store'],
    queryFn: () => api.get('/store').then(r => r.data.store)
  })

  useEffect(() => {
    if (store) {
      setForm({
        name: store.name || '', phone: store.phone || '',
        address: store.address || '', nif: store.nif || '', nis: store.nis || '', rc: store.rc || '', ai: store.ai || '', vatRate: store.vatRate || '', stampRate: store.stampRate || '', stampMin: store.stampMin || '', stampMax: store.stampMax || '', invoicePlace: store.invoicePlace || '', currency: store.currency || 'DZD',
        warrantyDays: store.warrantyDays ?? DEFAULT_WARRANTY_DAYS,
        ...Object.fromEntries(FEATURES.map(k => [k, store[k]])), drawerFloat: store.drawerFloat ?? 0,
        logoPath: store.logoPath || ''
      })
    }
  }, [store])

  // Load available printers
  useEffect(() => {
    window.api.getPrinters().then(list => {
      setPrinters(list || [])
    }).catch(() => {})
  }, [])

  const saveMutation = useMutation({
    mutationFn: (d) => api.put('/store', d),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['store'] })
      toast.success(t('settings.saved_success'))
    },
    onError: (err) => toast.error(err.response?.data?.error || t('settings.save_failed'))
  })

  const handleSave = () => {
    // Persist printer settings to localStorage
    localStorage.setItem('warshati_printer', selectedPrinter)
    localStorage.setItem('warshati_receipt_width', receiptWidth)
    localStorage.setItem('warshati_ticket_width', ticketWidth)
    localStorage.setItem('warshati_report_width', reportWidth)
    localStorage.setItem('warshati_print_area', printArea)
    localStorage.setItem('warshati_show_print_dialog', showDialog)
    saveMutation.mutate({
      ...form,
      warrantyDays: parseInt(form.warrantyDays),
      drawerFloat: parseInt(form.drawerFloat) || 0
    })
  }

  // Logo: shrunk to 256 px at most (PNG) so it stays small in the database and prints fast
  const pickLogo = (file) => {
    if (!file) return
    const img = new Image()
    img.onload = () => {
      const scale = Math.min(1, 256 / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale)
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
      setForm(f => ({ ...f, logoPath: canvas.toDataURL('image/png') }))
      URL.revokeObjectURL(img.src)
    }
    img.onerror = () => toast.error(t('settings.logo_bad'))
    img.src = URL.createObjectURL(file)
  }

  const handleLanguageChange = (e) => {
    i18n.changeLanguage(e.target.value)
  }

  const handleTestPrint = async () => {
    if (!selectedPrinter) return
    setTestingPrint(true)
    try {

      const html = `
        <div style="box-sizing: border-box; width: 100%; text-align:center;">
          ${printHeader(form)}
          <div style="border-top:2px solid #000; margin:10px 0;"></div>
          <p style="margin:0; font-size:11px;">Test Print / تجربة الطباعة</p>
          <div style="border-top:1px dashed #000; margin:8px 0;"></div>
          <div style="text-align:left; font-size:11px;">
            <p style="margin:2px 0;">Printer: ${selectedPrinter}</p>
            <p style="margin:2px 0;">Receipt Width (Test): ${receiptWidth}</p>
            <p style="margin:2px 0;">Date: ${new Date().toLocaleString()}</p>
          </div>
          <div style="border-top:1px dashed #000; margin:8px 0;"></div>
          <p style="margin:0; font-size:11px;">✓ Working correctly! / يعمل بنجاح</p>
        </div>
      `
      const result = await window.api.printReceipt({ html, printerName: selectedPrinter, width: receiptWidth, area: printArea })
      if (result.success) toast.success(t('settings.printer_test_success'))
      else toast.error(t('settings.printer_test_fail', { error: result.error || 'Unknown error' }))
    } catch (err) {
      toast.error(t('settings.printer_test_fail', { error: err.message }))
    } finally {
      setTestingPrint(false)
    }
  }

  return (
    <div className="animate-fade-in max-w-2xl">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-[22px] leading-[30px] font-semibold text-foreground">{t('settings.title')}</h1>
          <p className="text-sm text-muted-foreground mt-1">{t('settings.subtitle')}</p>
        </div>
        <Button onClick={handleSave} loading={saveMutation.isPending}><Save className="h-4 w-4" /> {t('settings.save')}</Button>
      </div>

      <div className="border border-border rounded-md bg-card p-6 space-y-5">
        <div className="flex items-center gap-3 pb-4 border-b border-border">
          <img src={markTile} alt="" className="h-10 w-10 shrink-0" />
          <div><p className="font-semibold text-foreground">Warshati — ورشتي</p><p className="text-xs text-muted-foreground">Phone Repair & Store Management</p></div>
        </div>

        <div className="grid grid-cols-2 gap-4 pb-4 border-b border-border">
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-foreground">{t('settings.language')}</label>
            <select value={i18n.language.split('-')[0]} onChange={handleLanguageChange} className="flex h-9 w-full rounded-sm border border-input bg-popover px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring">
              <option value="en">{t('settings.english')}</option>
              <option value="fr">{t('settings.french')}</option>
              <option value="ar">{t('settings.arabic')}</option>
            </select>
          </div>
        </div>

        {/* The shop's logo: printed at the top of receipts, tickets and reports instead of the Warshati mark */}
        <div className="flex items-center gap-4">
          <div className="h-16 w-16 shrink-0 rounded-md border border-border bg-white flex items-center justify-center overflow-hidden">
            {form.logoPath ? <img src={form.logoPath} alt="" className="max-h-full max-w-full object-contain" /> : <ImageIcon className="h-6 w-6 text-muted-foreground" />}
          </div>
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-foreground">{t('settings.logo')}</p>
            <div className="flex gap-2">
              <label className="inline-flex items-center gap-1.5 h-8 px-3 rounded-sm border border-input text-sm cursor-pointer hover:bg-accent">
                <Upload className="h-3.5 w-3.5" /> {t('settings.logo_choose')}
                <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={e => { pickLogo(e.target.files?.[0]); e.target.value = '' }} />
              </label>
              {form.logoPath && <Button variant="outline" size="sm" onClick={() => setForm({ ...form, logoPath: '' })}>{t('settings.logo_remove')}</Button>}
            </div>
            <p className="text-xs text-muted-foreground">{t('settings.logo_hint')}</p>
          </div>
        </div>

        <Input label={t('settings.store_name')} value={form.name} onChange={e => setForm({...form, name: e.target.value})} />
        <Input label={t('settings.phone')} value={form.phone} onChange={e => setForm({...form, phone: e.target.value})} />
        <Input label={t('settings.address')} value={form.address} onChange={e => setForm({...form, address: e.target.value})} />

        {/* Legal numbers: printed in the header of A4 invoices */}
        <div className="space-y-2">
          <div><p className="text-sm font-medium text-foreground">{t('invoice.legal_title')}</p><p className="text-xs text-muted-foreground">{t('invoice.legal_hint')}</p></div>
          <div className="grid grid-cols-2 gap-4">
            {['nif', 'nis', 'rc', 'ai'].map(k => <Input key={k} label={t(`invoice.${k}_long`)} dir="ltr" value={form[k]} onChange={e => setForm({ ...form, [k]: e.target.value })} />)}
          </div>
        </div>

        {/* Optional taxes on A4 invoices: empty = off */}
        <div className="space-y-2">
          <p className="text-sm font-medium text-foreground">{t('invoice.tax_title')}</p>
          <div className="grid grid-cols-2 gap-4">
            <Input label={t('invoice.place')} value={form.invoicePlace} onChange={e => setForm({ ...form, invoicePlace: e.target.value })} />
            <div className="space-y-1"><Input label={t('invoice.vat_rate')} type="number" min="0" max="100" step="any" dir="ltr" value={form.vatRate} onChange={e => setForm({ ...form, vatRate: e.target.value })} /><p className="text-xs text-muted-foreground">{t('invoice.vat_hint')}</p></div>
          </div>
          <div className="grid grid-cols-3 gap-4">
            <Input label={t('invoice.stamp_rate')} type="number" min="0" max="100" step="any" dir="ltr" value={form.stampRate} onChange={e => setForm({ ...form, stampRate: e.target.value })} />
            <Input label={t('invoice.stamp_min')} type="number" min="0" dir="ltr" value={form.stampMin} onChange={e => setForm({ ...form, stampMin: e.target.value })} />
            <Input label={t('invoice.stamp_max')} type="number" min="0" dir="ltr" value={form.stampMax} onChange={e => setForm({ ...form, stampMax: e.target.value })} />
          </div>
          <p className="text-xs text-muted-foreground">{t('invoice.stamp_hint')}</p>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-foreground">{t('settings.currency')}</label>
            <select value={form.currency} onChange={e => setForm({...form, currency: e.target.value})} className="flex h-9 w-full rounded-sm border border-input bg-popover px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring">
              <option value="DZD">DZD (Algerian Dinar)</option>
              <option value="USD">USD (US Dollar)</option>
              <option value="EUR">EUR (Euro)</option>
              <option value="SAR">SAR (Saudi Riyal)</option>
              <option value="MAD">MAD (Moroccan Dirham)</option>
              <option value="TND">TND (Tunisian Dinar)</option>
            </select>
          </div>
          <Input label={t('settings.warranty_days')} type="number" value={form.warrantyDays} onChange={e => setForm({...form, warrantyDays: e.target.value})} />
        </div>

        {/* Optional features: each one with a short explanation */}
        <div className="pt-4 border-t border-border space-y-3">
          <div className="flex items-center gap-2 mb-1">
            <ToggleRight className="w-5 h-5 text-primary" />
            <h3 className="font-semibold text-foreground">{t('settings.features.title')}</h3>
          </div>
          {FEATURES.map(key => (
            <div key={key} className="flex gap-3 p-3 rounded-md border border-border">
              <input type="checkbox" id={key} checked={!!form[key]} onChange={e => setForm({ ...form, [key]: e.target.checked })}
                className="mt-0.5 w-4 h-4 shrink-0 rounded border-input text-primary focus:ring-2 focus:ring-primary cursor-pointer" />
              <div className="flex-1 min-w-0 space-y-2">
                <label htmlFor={key} className="block cursor-pointer">
                  <span className="block text-sm font-medium text-foreground">{t(`settings.features.${key}`)}</span>
                  <span className="block text-xs text-muted-foreground">{t(`settings.features.${key}_desc`)}</span>
                </label>
                {key === 'featDrawerFloat' && form.featDrawerFloat && (
                  <div className="max-w-[200px]"><Input label={t('settings.features.drawer_amount')} type="number" min="0" value={form.drawerFloat} onChange={e => setForm({ ...form, drawerFloat: e.target.value })} /></div>
                )}
                {key === 'featRepairmen' && form.featRepairmen && (
                  <Link to="/settings/repairmen" className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"><Wrench className="h-3.5 w-3.5" /> {t('repairmen.manage')}</Link>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Printer Settings */}
        <div className="pt-4 border-t border-border space-y-4">
          <div className="flex items-center gap-2 mb-2">
            <Printer className="w-5 h-5 text-primary" />
            <h3 className="font-semibold text-foreground">{t('settings.printer')}</h3>
          </div>

          <div className="grid grid-cols-2 gap-x-4 gap-y-6">
            <div className="space-y-1.5 col-span-2">
              <label className="text-sm font-medium text-foreground">{t('settings.printer_select')}</label>
              <select 
                value={selectedPrinter} 
                onChange={e => setSelectedPrinter(e.target.value)} 
                className="flex h-9 w-full rounded-sm border border-input bg-popover px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              >
                <option value="">{t('settings.printer_none')}</option>
                {printers.map(p => (
                  <option key={p.name} value={p.name}>{p.name}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium text-foreground">{t('settings.receipt_width', 'Receipt Paper Size')}</label>
              <select value={receiptWidth} onChange={e => setReceiptWidth(e.target.value)} className="flex h-9 w-full rounded-sm border border-input bg-popover px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring">
                <option value="58mm">58mm</option><option value="80mm">80mm</option><option value="A4">A4</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium text-foreground">{t('settings.ticket_width', 'Ticket Paper Size')}</label>
              <select value={ticketWidth} onChange={e => setTicketWidth(e.target.value)} className="flex h-9 w-full rounded-sm border border-input bg-popover px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring">
                <option value="58mm">58mm</option><option value="80mm">80mm</option><option value="A4">A4</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium text-foreground">{t('settings.report_width', 'Report Paper Size')}</label>
              <select value={reportWidth} onChange={e => setReportWidth(e.target.value)} className="flex h-9 w-full rounded-sm border border-input bg-popover px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring" disabled>
                <option value="A4">A4</option>
              </select>
            </div>

            {/* Thermal paper: printable width (the right side is cut when it is too wide) */}
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-foreground">{t('settings.print_area')}</label>
              <select value={printArea} onChange={e => setPrintArea(e.target.value)} className="flex h-9 w-full rounded-sm border border-input bg-popover px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring">
                <option value="">{t('settings.print_area_auto')}</option>
                {[70, 68, 66, 64, 60].map(mm => <option key={mm} value={mm}>{mm} mm</option>)}
              </select>
              <p className="text-xs text-muted-foreground">{t('settings.print_area_hint')}</p>
            </div>
          </div>

          {selectedPrinter && (
            <div className="flex flex-col gap-3 pt-2">
              <div className="flex items-center gap-2">
                <input 
                  type="checkbox" 
                  id="showDialog" 
                  checked={showDialog} 
                  onChange={e => setShowDialog(e.target.checked)}
                  className="w-4 h-4 text-primary rounded border-input bg-background focus:ring-2 focus:ring-primary"
                />
                <label htmlFor="showDialog" className="text-sm font-medium text-foreground cursor-pointer">
                  {t('settings.printer_show_dialog', 'Always show system print dialog (Manual)')}
                </label>
              </div>

              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={handleTestPrint} loading={testingPrint}>
                  <Printer className="h-4 w-4" /> {t('settings.printer_test')}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
