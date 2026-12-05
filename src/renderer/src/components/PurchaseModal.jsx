import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Plus, Trash2, Printer, UserPlus, PackagePlus, X } from 'lucide-react'
import api from '../lib/api'
import { useCurrency } from '../lib/currency'
import { useAuth } from '../lib/auth'
import { usePrint } from '../lib/usePrint'
import { purchaseInvoiceHtml } from '../lib/a4'
import { useToast } from './ui/Toast'
import Button from './ui/Button'
import Input from './ui/Input'
import Combobox from './ui/Combobox'
import Modal from './ui/Modal'

const TYPES = ['PART', 'ACCESSORY', 'PHONE_NEW', 'PHONE_USED']
const emptyLine = () => ({ itemId: '', newItem: null, quantity: '1', unitCost: '' })
const selectCls = 'h-9 rounded-sm border border-input bg-popover px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring'
const numCls = 'h-9 rounded-sm border border-input bg-popover px-2 text-sm'

/**
 * Buy from a supplier, in one window: pick the supplier (or type a new one), the items (or create a new one),
 * and say what is paid now. What is left becomes a debt to the supplier. Afterwards: the A4 invoice.
 * supplierId: the supplier is already known (opened from his page).
 */
export default function PurchaseModal({ open, onClose, supplierId }) {
  const { t, i18n } = useTranslation()
  const cur = useCurrency()
  const toast = useToast()
  const print = usePrint()
  const { can } = useAuth()
  const queryClient = useQueryClient()
  const [supplier, setSupplier] = useState('') // id of a known supplier
  const [newSupplier, setNewSupplier] = useState(null) // { name, phone, nif, rc } typed in this window
  const [lines, setLines] = useState([emptyLine()])
  const [paid, setPaid] = useState(null) // null = everything (until the user types)
  const [notes, setNotes] = useState('')
  const [done, setDone] = useState(null) // the saved order, while the invoice is offered

  useEffect(() => {
    if (open) { setSupplier(supplierId || ''); setNewSupplier(null); setLines([emptyLine()]); setPaid(null); setNotes(''); setDone(null) }
  }, [open, supplierId])

  const { data: suppliers = [] } = useQuery({ queryKey: ['suppliers', 'all'], queryFn: () => api.get('/suppliers').then(r => r.data.suppliers), enabled: open && !supplierId })
  const { data: items = [] } = useQuery({ queryKey: ['inventory'], queryFn: () => api.get('/inventory').then(r => r.data.items), enabled: open })
  const { data: store } = useQuery({ queryKey: ['store'], queryFn: () => api.get('/store').then(r => r.data.store), enabled: open })

  const setLine = (i, patch) => setLines(ls => ls.map((l, k) => k === i ? { ...l, ...patch } : l))
  const parsed = lines.map(l => ({ ...l, qty: parseInt(l.quantity), cost: parseFloat(l.unitCost) }))
  const total = parsed.reduce((s, l) => s + (l.qty > 0 && l.cost >= 0 ? l.qty * l.cost : 0), 0)
  const payNow = Math.min(total, paid === null ? total : Math.max(0, parseFloat(paid) || 0))
  const left = total - payNow

  const supplierOptions = suppliers.map(s => ({ value: s.id, label: s.name, sub: s.phone || '' }))
  const itemOptions = items.map(i => ({
    value: i.id, label: `${i.name}${i.brand ? ` (${[i.brand, i.model].filter(Boolean).join(' ')})` : ''}`,
    sub: `${i.quantity} · ${Number(i.buyPrice).toLocaleString()} ${cur}`, keywords: `${i.sku || ''} ${i.barcode || ''} ${i.brand || ''} ${i.model || ''}`
  }))

  const mutation = useMutation({
    mutationFn: (d) => api.post('/purchase-orders', d),
    onSuccess: (res) => {
      for (const key of ['suppliers', 'supplier', 'inventory', 'expenses', 'daily-close-preview', 'purchase-orders']) queryClient.invalidateQueries({ queryKey: [key] })
      toast.success(t('buy.success', { num: res.data.order.orderNumber }))
      setDone(res.data.order)
    },
    onError: (err) => toast.error(err.response?.data?.error || t('finance.suppliers.err_failed'))
  })

  const submit = () => {
    if (!supplier && !newSupplier?.name?.trim()) return toast.warning(t('buy.err_supplier'))
    const ok = parsed.every(l => (l.itemId || l.newItem?.name?.trim()) && l.qty > 0 && l.cost >= 0)
    if (!ok) return toast.warning(t('buy.err_lines'))
    if (parsed.some(l => l.newItem && (!l.newItem.type || l.newItem.sellPrice === '' || !(parseFloat(l.newItem.sellPrice) >= 0)))) return toast.warning(t('buy.err_new_item'))
    mutation.mutate({
      ...(supplier ? { supplierId: supplier } : { supplier: { ...newSupplier, name: newSupplier.name.trim() } }),
      lines: parsed.map(l => l.newItem
        ? { newItem: { type: l.newItem.type, name: l.newItem.name.trim(), sellPrice: parseFloat(l.newItem.sellPrice) }, quantity: l.qty, unitCost: l.cost }
        : { inventoryItemId: l.itemId, quantity: l.qty, unitCost: l.cost }),
      paidAmount: payNow, notes: notes || undefined
    })
  }

  const printInvoice = () => print.print(purchaseInvoiceHtml({ t, dir: i18n.dir(), lang: i18n.resolvedLanguage || i18n.language, store, cur, order: done }), 'invoice')
  const money = (v) => `${Number(v).toLocaleString()} ${cur}`

  if (done) {
    return (
      <Modal open={open} onClose={onClose} title={t('buy.title')} size="sm"
        footer={<><Button variant="outline" onClick={onClose}>{t('finance.debts.btn_no')}</Button><Button onClick={() => { printInvoice(); onClose() }}><Printer className="h-4 w-4" /> {t('buy.print_prompt')}</Button></>}>
        <p className="text-sm text-muted-foreground">{t('buy.success', { num: done.orderNumber })} · {money(done.totalAmount)}</p>
      </Modal>
    )
  }

  return (
    <Modal open={open} onClose={onClose} title={t('buy.title')} size="xl"
      footer={<><Button variant="outline" onClick={onClose}>{t('finance.suppliers.btn_cancel')}</Button><Button onClick={submit} loading={mutation.isPending}>{t('buy.create')}</Button></>}>
      <div className="space-y-4">
        {!supplierId && (
          <div className="space-y-2">
            <Combobox label={t('buy.supplier')} value={supplier} options={supplierOptions} placeholder={t('buy.supplier_ph')} emptyText={t('buy.supplier_ph')}
              onChange={(v) => { setSupplier(v || ''); if (v) setNewSupplier(null) }}
              footer={(close, query) => query.trim() && (
                <button type="button" onMouseDown={(e) => { e.preventDefault(); setSupplier(''); setNewSupplier({ name: query.trim(), phone: '', nif: '', rc: '' }); close() }}
                  className="flex w-full items-center gap-2 px-2 py-2 text-[13px] text-primary hover:bg-accent cursor-pointer"><UserPlus className="h-4 w-4" /> {t('buy.supplier_add', { name: query.trim() })}</button>
              )} />
            {newSupplier && (
              <div className="p-3 border border-dashed border-border rounded-md space-y-3">
                <div className="flex items-center justify-between"><p className="text-xs text-muted-foreground">{t('buy.supplier_new')}</p>
                  <button type="button" onClick={() => setNewSupplier(null)} className="p-1 text-muted-foreground hover:text-foreground cursor-pointer"><X className="h-3.5 w-3.5" /></button></div>
                <div className="grid grid-cols-2 gap-3">
                  <Input label={t('finance.suppliers.lbl_name')} value={newSupplier.name} onChange={e => setNewSupplier({ ...newSupplier, name: e.target.value })} />
                  <Input label={t('finance.suppliers.lbl_phone')} dir="ltr" value={newSupplier.phone} onChange={e => setNewSupplier({ ...newSupplier, phone: e.target.value })} />
                  <Input label={t('invoice.nif')} dir="ltr" value={newSupplier.nif} onChange={e => setNewSupplier({ ...newSupplier, nif: e.target.value })} />
                  <Input label={t('invoice.rc')} dir="ltr" value={newSupplier.rc} onChange={e => setNewSupplier({ ...newSupplier, rc: e.target.value })} />
                </div>
              </div>
            )}
          </div>
        )}

        <div className="space-y-2">
          <div className="grid grid-cols-12 gap-2 text-xs font-medium text-muted-foreground">
            <span className="col-span-6">{t('buy.item')}</span><span className="col-span-2">{t('buy.qty')}</span><span className="col-span-3">{t('buy.unit_cost')}</span>
          </div>
          {lines.map((line, i) => (
            <div key={i} className="space-y-2">
              <div className="grid grid-cols-12 gap-2 items-start">
                <div className="col-span-6">
                  {line.newItem
                    ? <div className="flex gap-1"><input value={line.newItem.name} onChange={e => setLine(i, { newItem: { ...line.newItem, name: e.target.value } })} className={`${numCls} flex-1 min-w-0`} />
                        <button type="button" onClick={() => setLine(i, { newItem: null })} aria-label={t('finance.suppliers.btn_cancel')} className="p-1.5 text-muted-foreground hover:text-foreground cursor-pointer"><X className="h-4 w-4" /></button></div>
                    : <Combobox value={line.itemId} options={itemOptions} placeholder={t('buy.item_ph')} emptyText={t('buy.item_ph')} rankByPosition
                        onChange={(v) => { const it = items.find(x => x.id === v); setLine(i, { itemId: v || '', unitCost: it ? String(Number(it.buyPrice)) : line.unitCost }) }}
                        footer={can('inventory_edit') ? (close, query) => query.trim() && (
                          <button type="button" onMouseDown={(e) => { e.preventDefault(); setLine(i, { itemId: '', newItem: { name: query.trim(), type: 'PART', sellPrice: '' } }); close() }}
                            className="flex w-full items-center gap-2 px-2 py-2 text-[13px] text-primary hover:bg-accent cursor-pointer"><PackagePlus className="h-4 w-4" /> {t('buy.item_add', { name: query.trim() })}</button>
                        ) : undefined} />}
                </div>
                <input type="number" min="1" value={line.quantity} onChange={e => setLine(i, { quantity: e.target.value })} className={`col-span-2 ${numCls}`} />
                <input type="number" min="0" value={line.unitCost} onChange={e => setLine(i, { unitCost: e.target.value })} className={`col-span-3 ${numCls}`} />
                <button type="button" onClick={() => setLines(ls => ls.filter((_, k) => k !== i))} disabled={lines.length === 1} className="col-span-1 p-1.5 mt-0.5 rounded-sm text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-30 cursor-pointer"><Trash2 className="h-4 w-4" /></button>
              </div>
              {line.newItem && (
                <div className="ms-2 ps-3 border-s-2 border-primary/40 grid grid-cols-12 gap-2 items-center">
                  <span className="col-span-12 text-xs text-muted-foreground">{t('buy.item_new_hint')}</span>
                  <select value={line.newItem.type} onChange={e => setLine(i, { newItem: { ...line.newItem, type: e.target.value } })} className={`col-span-6 ${selectCls}`} aria-label={t('buy.type')}>
                    {TYPES.map(k => <option key={k} value={k}>{t(`inventory.types.${k.toLowerCase()}`)}</option>)}
                  </select>
                  <input type="number" min="0" placeholder={t('buy.sell_price')} aria-label={t('buy.sell_price')} value={line.newItem.sellPrice} onChange={e => setLine(i, { newItem: { ...line.newItem, sellPrice: e.target.value } })} className={`col-span-3 ${numCls}`} />
                </div>
              )}
            </div>
          ))}
          <Button variant="outline" size="sm" onClick={() => setLines(ls => [...ls, emptyLine()])}><Plus className="h-3.5 w-3.5" /> {t('buy.add_line')}</Button>
        </div>

        <div className="grid grid-cols-2 gap-4 items-end">
          <div className="space-y-1">
            <Input label={t('buy.paid')} type="number" min="0" value={paid === null ? String(total) : paid} onChange={e => setPaid(e.target.value)} />
            <p className="text-xs text-muted-foreground">{t('buy.paid_hint')}</p>
          </div>
          <Input label={t('buy.notes')} value={notes} onChange={e => setNotes(e.target.value)} />
        </div>

        <div className="p-3 bg-muted rounded-md text-sm space-y-1">
          <div className="flex justify-between"><span className="text-muted-foreground">{t('buy.total')}:</span><span className="font-bold">{money(total)}</span></div>
          {left > 0 && <div className="text-destructive font-medium">{t('buy.left', { amount: money(left) })}</div>}
        </div>
      </div>
    </Modal>
  )
}
