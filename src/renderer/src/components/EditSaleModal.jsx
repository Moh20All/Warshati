import { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Trash2, Plus } from 'lucide-react'
import api from '../lib/api'
import { useCurrency } from '../lib/currency'
import { useToast } from './ui/Toast'
import Button from './ui/Button'
import Input from './ui/Input'
import Combobox from './ui/Combobox'
import Modal from './ui/Modal'

const numCls = 'h-9 rounded-sm border border-input bg-popover px-2 text-sm'
const lineOf = (i) => ({ inventoryItemId: i.inventoryItemId || '', description: i.description || i.inventoryItem?.name || '', quantity: String(i.quantity), unitPrice: String(Number(i.unitPrice)), warrantyDays: i.warrantyDays || 0, unitCost: Number(i.unitCost) || 0 })

/**
 * Correct an invoice after the sale: the client swaps an item, the price changes, the customer was wrong…
 * Stock and debt follow (PUT /sales/:id). Not for repair invoices (their price comes from the repair).
 */
export default function EditSaleModal({ sale, onClose, onSaved }) {
  const { t } = useTranslation()
  const cur = useCurrency()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [lines, setLines] = useState([])
  const [discount, setDiscount] = useState('0')
  const [customerId, setCustomerId] = useState('')
  const [notes, setNotes] = useState('')
  const [payNow, setPayNow] = useState('')

  useEffect(() => {
    if (sale) {
      setLines((sale.items || []).map(lineOf)); setDiscount(String(Number(sale.discountAmount) || 0))
      setCustomerId(sale.customerId || ''); setNotes(sale.notes || ''); setPayNow('')
    }
  }, [sale])

  const { data: items = [] } = useQuery({ queryKey: ['inventory'], queryFn: () => api.get('/inventory').then(r => r.data.items), enabled: !!sale })
  const { data: customers = [] } = useQuery({ queryKey: ['customers', ''], queryFn: () => api.get('/customers').then(r => r.data.customers), enabled: !!sale })

  const setLine = (i, patch) => setLines(ls => ls.map((l, k) => k === i ? { ...l, ...patch } : l))
  const money = (v) => `${Number(v).toLocaleString()} ${cur}`

  const mutation = useMutation({
    mutationFn: (d) => api.put(`/sales/${sale.id}`, d),
    onSuccess: (res) => {
      for (const key of ['sales', 'inventory', 'daily-close-preview', 'customers', 'customer', 'debts']) queryClient.invalidateQueries({ queryKey: [key] })
      const back = res.data.giveBack
      toast.success(`${t('edit_invoice.success', { num: sale.saleNumber })}${back > 0 ? ` · ${t('edit_invoice.give_back', { amount: money(back) })}` : ''}`)
      onSaved?.(res.data.sale)
      onClose()
    },
    onError: (err) => toast.error(err.response?.data?.error === 'GIVE_BACK_OLD' ? t('edit_invoice.err_give_back_old') : err.response?.data?.error || 'Failed')
  })

  if (!sale) return null

  const parsed = lines.map(l => ({ ...l, qty: parseInt(l.quantity), price: parseFloat(l.unitPrice) }))
  const valid = parsed.length > 0 && parsed.every(l => l.qty > 0 && l.price >= 0 && (l.inventoryItemId || l.description.trim()))
  const subtotal = parsed.reduce((s, l) => s + (l.qty > 0 && l.price >= 0 ? l.qty * l.price : 0), 0)
  const disc = Math.max(0, parseFloat(discount) || 0)
  const total = subtotal - disc - Number(sale.tradeInCredit || 0)
  const debtPaid = Number(sale.debtEntry?.paidAmount || 0)
  const oldPaid = Number(sale.amountPaid)
  const collected = oldPaid + debtPaid
  const diff = total - collected
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const sameDay = new Date(sale.createdAt) >= today
  const giveBack = Math.max(0, oldPaid - (total - debtPaid))
  const pay = Math.max(0, parseFloat(payNow) || 0)
  const owed = diff > 0 ? Math.max(0, diff - Math.min(pay, diff)) : 0
  const blocked = total < 0 || (giveBack > 0 && !sameDay) || (total - debtPaid < 0)
  const needCustomer = owed > 0.001 && !customerId

  const itemOptions = items.filter(i => i.isActive !== false).map(i => ({
    value: i.id, label: `${i.name}${i.brand ? ` (${[i.brand, i.model].filter(Boolean).join(' ')})` : ''}`,
    sub: `${i.quantity} · ${Number(i.sellPrice).toLocaleString()} ${cur}`, keywords: `${i.sku || ''} ${i.barcode || ''} ${i.brand || ''} ${i.model || ''}`
  }))
  const customerOptions = customers.map(c => ({ value: c.id, label: c.name, sub: c.phone || '' }))

  const addItem = (v) => {
    const it = items.find(x => x.id === v)
    if (it) setLines(ls => [...ls, { inventoryItemId: it.id, description: it.name, quantity: '1', unitPrice: String(Number(it.sellPrice)), warrantyDays: it.warrantyDays || 0, unitCost: 0 }])
  }
  const save = () => {
    if (needCustomer) return toast.warning(t('edit_invoice.err_customer'))
    mutation.mutate({
      items: parsed.map(l => ({ inventoryItemId: l.inventoryItemId || undefined, description: l.description, quantity: l.qty, unitPrice: l.price, warrantyDays: l.warrantyDays, unitCost: l.unitCost })),
      discount: disc, customerId: customerId || '', notes, payNow: pay
    })
  }

  return (
    <Modal open={!!sale} onClose={onClose} title={t('edit_invoice.title', { num: sale.saleNumber })} size="xl"
      footer={<><Button variant="outline" onClick={onClose}>{t('finance.suppliers.btn_cancel')}</Button><Button onClick={save} loading={mutation.isPending} disabled={!valid || blocked}>{t('edit_invoice.save')}</Button></>}>
      <div className="space-y-4">
        <div className="space-y-2">
          <div className="grid grid-cols-12 gap-2 text-xs font-medium text-muted-foreground">
            <span className="col-span-6">{t('edit_invoice.item')}</span><span className="col-span-2">{t('edit_invoice.qty')}</span><span className="col-span-3">{t('edit_invoice.price')}</span>
          </div>
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-12 gap-2 items-center">
              {l.inventoryItemId
                ? <span className="col-span-6 text-sm truncate" title={l.description}>{l.description}</span>
                : <input value={l.description} onChange={e => setLine(i, { description: e.target.value })} placeholder={t('edit_invoice.free_ph')} className={`col-span-6 ${numCls}`} />}
              <input type="number" min="1" value={l.quantity} onChange={e => setLine(i, { quantity: e.target.value })} className={`col-span-2 ${numCls}`} />
              <input type="number" min="0" value={l.unitPrice} onChange={e => setLine(i, { unitPrice: e.target.value })} className={`col-span-3 ${numCls}`} />
              <button type="button" onClick={() => setLines(ls => ls.filter((_, k) => k !== i))} disabled={lines.length === 1} className="col-span-1 p-1.5 rounded-sm text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-30 cursor-pointer"><Trash2 className="h-4 w-4" /></button>
            </div>
          ))}
          <Combobox value="" options={itemOptions} placeholder={t('edit_invoice.item_ph')} emptyText={t('edit_invoice.item_ph')} rankByPosition
            onChange={(v) => v && addItem(v)}
            footer={(close, query) => query.trim() && (
              <button type="button" onMouseDown={(e) => { e.preventDefault(); setLines(ls => [...ls, { inventoryItemId: '', description: query.trim(), quantity: '1', unitPrice: '0', warrantyDays: 0, unitCost: 0 }]); close() }}
                className="flex w-full items-center gap-2 px-2 py-2 text-[13px] text-primary hover:bg-accent cursor-pointer"><Plus className="h-4 w-4" /> {t('edit_invoice.free_ph')}: {query.trim()}</button>
            )} />
          <p className="text-xs text-muted-foreground">{t('edit_invoice.stock_note')}</p>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <Combobox label={t('edit_invoice.customer')} value={customerId} options={customerOptions} placeholder={t('sales.invoices.walk_in')} emptyText={t('sales.invoices.walk_in')} onChange={(v) => setCustomerId(v || '')} />
          <Input label={t('edit_invoice.discount')} type="number" min="0" value={discount} onChange={e => setDiscount(e.target.value)} />
        </div>
        <Input label={t('edit_invoice.notes')} value={notes} onChange={e => setNotes(e.target.value)} />

        <div className="p-3 bg-muted rounded-md text-sm space-y-1">
          <div className="flex justify-between"><span className="text-muted-foreground">{t('edit_invoice.total')}:</span><span className="font-bold">{money(total)}</span></div>
          <div className="flex justify-between"><span className="text-muted-foreground">{t('edit_invoice.collected')}:</span><span>{money(collected)}</span></div>
          {diff > 0.001 && <div className="text-warning">{t('edit_invoice.more', { amount: money(diff) })}</div>}
          {diff < -0.001 && <div className="text-warning">{t('edit_invoice.less', { amount: money(-diff) })}</div>}
        </div>

        {diff > 0.001 && (
          <div className="max-w-xs"><Input label={t('edit_invoice.pay_now')} type="number" min="0" value={payNow} onChange={e => setPayNow(e.target.value)} /></div>
        )}
        {owed > 0.001 && <p className="text-sm font-medium text-destructive">{t('edit_invoice.will_owe', { amount: money(owed) })}</p>}
        {needCustomer && <p className="text-sm text-destructive">{t('edit_invoice.err_customer')}</p>}
        {giveBack > 0 && sameDay && <p className="text-sm font-medium text-destructive">{t('edit_invoice.give_back', { amount: money(giveBack) })}</p>}
        {giveBack > 0 && !sameDay && <p className="text-sm text-destructive">{t('edit_invoice.err_give_back_old')}</p>}
      </div>
    </Modal>
  )
}
