import { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Phone, Mail, StickyNote, Wrench, ShoppingCart, CreditCard, ArrowLeftRight, Pencil, MapPin } from 'lucide-react'
import api from '../../lib/api'
import { useCurrency } from '../../lib/currency'
import { useAuth } from '../../lib/auth'
import Button from '../../components/ui/Button'
import Input from '../../components/ui/Input'
import Modal from '../../components/ui/Modal'
import { useToast } from '../../components/ui/Toast'
import Badge from '../../components/ui/Badge'
import StatusBadge from '../../components/ui/StatusBadge'
import Table from '../../components/ui/Table'

export default function CustomerProfile() {
  const { t } = useTranslation()
  const { id } = useParams()
  const navigate = useNavigate()
  const { can } = useAuth()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [edit, setEdit] = useState(null) // the fields while the dialog is open

  const tabs = [
    { key: 'repairs', label: t('customers.tabs.repairs'), icon: Wrench, perm: ['tickets', 'my_repairs'] },
    { key: 'sales', label: t('customers.tabs.sales'), icon: ShoppingCart, perm: ['invoices'] },
    { key: 'debt', label: t('customers.tabs.debt'), icon: CreditCard, perm: ['debts'] },
    { key: 'tradeins', label: t('customers.tabs.tradeins'), icon: ArrowLeftRight, perm: ['tradeins'] }
  ].filter(tab => can(...tab.perm))

  const [activeTab, setActiveTab] = useState(tabs[0]?.key || null)
  useEffect(() => {
    if (tabs.length && !tabs.some(tab => tab.key === activeTab)) setActiveTab(tabs[0].key)
  }, [tabs.map(x => x.key).join(','), activeTab]) // eslint-disable-line react-hooks/exhaustive-deps

  const { data: customer, isLoading } = useQuery({
    queryKey: ['customer', id],
    queryFn: () => api.get(`/customers/${id}`).then(r => r.data.customer)
  })

  const editMutation = useMutation({
    mutationFn: (d) => api.put(`/customers/${id}`, d),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['customer', id] }); queryClient.invalidateQueries({ queryKey: ['customers'] }); setEdit(null); toast.success(t('invoice.customer_saved')) },
    onError: (err) => toast.error(err.response?.data?.error || 'Failed')
  })

  if (isLoading) return <div className="text-center py-12 text-sm text-muted-foreground">{t('customers.loading')}</div>
  if (!customer) return <div className="text-center py-12 text-sm text-destructive">{t('customers.not_found')}</div>

  return (
    <div className="animate-fade-in">
      {/* Header */}
      <div className="flex items-center gap-3 mb-6">
        <button onClick={() => navigate('/customers')} className="p-1.5 rounded-md text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="flex-1">
          <h1 className="text-[22px] leading-[30px] font-semibold text-foreground">{customer.name}</h1>
          <div className="flex items-center gap-4 mt-1 text-sm text-muted-foreground">
            <span className="flex items-center gap-1"><Phone className="h-3.5 w-3.5" /><bdi dir="ltr">{customer.phone}</bdi></span>
            {customer.email && <span className="flex items-center gap-1"><Mail className="h-3.5 w-3.5" />{customer.email}</span>}
            {customer.address && <span className="flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{customer.address}</span>}
            {customer.nif && <span>{t('invoice.nif')}: <bdi dir="ltr">{customer.nif}</bdi></span>}
          </div>
        </div>
        {can('customers') && <Button variant="outline" onClick={() => setEdit({ name: customer.name, phone: customer.phone || '', email: customer.email || '', address: customer.address || '', nif: customer.nif || '', notes: customer.notes || '' })}><Pencil className="h-4 w-4" /> {t('invoice.edit')}</Button>}
      </div>

      <Modal open={!!edit} onClose={() => setEdit(null)} title={t('invoice.customer_edit_title')}
        footer={<><Button variant="outline" onClick={() => setEdit(null)}>{t('customers.modal.cancel')}</Button><Button onClick={() => editMutation.mutate(edit)} loading={editMutation.isPending} disabled={!edit?.name.trim()}>{t('invoice.save')}</Button></>}>
        {edit && (
          <div className="space-y-4">
            <Input label={t('customers.modal.name')} value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} required autoFocus />
            <Input label={t('customers.modal.phone')} dir="ltr" value={edit.phone} onChange={e => setEdit({ ...edit, phone: e.target.value })} />
            <Input label={t('customers.modal.email_opt')} type="email" value={edit.email} onChange={e => setEdit({ ...edit, email: e.target.value })} />
            <Input label={t('invoice.address')} value={edit.address} onChange={e => setEdit({ ...edit, address: e.target.value })} />
            <Input label={t('invoice.nif_long')} dir="ltr" value={edit.nif} onChange={e => setEdit({ ...edit, nif: e.target.value })} />
            <Input label={t('customers.modal.notes')} value={edit.notes} onChange={e => setEdit({ ...edit, notes: e.target.value })} />
          </div>
        )}
      </Modal>

      {customer.notes && (
        <div className="flex items-start gap-2 mb-4 px-3 py-2 bg-muted rounded-md text-sm text-muted-foreground">
          <StickyNote className="h-4 w-4 mt-0.5 shrink-0" />
          {customer.notes}
        </div>
      )}

      {/* Tabs */}
      <div className="flex border-b border-border mb-6">
        {tabs.map(tab => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={`flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
              activeTab === tab.key
                ? 'border-primary text-primary'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            <tab.icon className="h-4 w-4" />
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {activeTab === 'repairs' && <RepairsTab tickets={customer.repairTickets || []} t={t} />}
      {activeTab === 'sales' && <SalesTab sales={customer.sales || []} t={t} />}
      {activeTab === 'debt' && <DebtTab debts={customer.debtLedger || []} t={t} />}
      {activeTab === 'tradeins' && <TradeInsTab tradeIns={customer.tradeIns || []} t={t} />}
    </div>
  )
}

function RepairsTab({ tickets, t }) {
  const cur = useCurrency()
  const columns = [
    { key: 'ticketNumber', label: t('customers.columns.ticket_num') },
    { key: 'deviceBrand', label: t('customers.columns.device'), render: (v, r) => `${v} ${r.deviceModel}` },
    { key: 'status', label: t('customers.columns.status'), render: (v) => <StatusBadge kind="ticket" value={v} /> },
    { key: 'priority', label: t('customers.columns.priority'), render: (v) => <StatusBadge kind="priority" value={v} /> },
    { key: 'finalCost', label: t('customers.columns.cost'), render: (v) => v ? `${Number(v).toLocaleString()} ${cur}` : '—' },
    { key: 'receivedAt', label: t('customers.columns.date'), render: (v) => new Date(v).toLocaleDateString() }
  ]
  return <Table columns={columns} data={tickets} emptyTitle={t('customers.empty.repairs_title')} emptyDescription={t('customers.empty.repairs_desc')} />
}

function SalesTab({ sales, t }) {
  const cur = useCurrency()
  const columns = [
    { key: 'saleNumber', label: t('customers.columns.invoice_num') },
    { key: 'status', label: t('customers.columns.status'), render: (v) => <StatusBadge kind="sale" value={v} /> },
    { key: 'total', label: t('customers.columns.total'), render: (v) => `${Number(v).toLocaleString()} ${cur}` },
    { key: 'paymentMethod', label: t('customers.columns.payment'), render: (v) => <StatusBadge kind="method" value={v} /> },
    { key: 'createdAt', label: t('customers.columns.date'), render: (v) => new Date(v).toLocaleDateString() }
  ]
  return <Table columns={columns} data={sales} emptyTitle={t('customers.empty.sales_title')} emptyDescription={t('customers.empty.sales_desc')} />
}

function DebtTab({ debts, t }) {
  const cur = useCurrency()
  const columns = [
    { key: 'type', label: t('customers.columns.type'), render: (v) => <StatusBadge kind="debtType" value={v} /> },
    { key: 'totalAmount', label: t('customers.columns.total'), render: (v) => `${Number(v).toLocaleString()} ${cur}` },
    { key: 'paidAmount', label: t('customers.columns.paid'), render: (v) => `${Number(v).toLocaleString()} ${cur}` },
    { key: 'remaining', label: t('customers.columns.remaining'), render: (v) => <span className="font-medium text-destructive">{Number(v).toLocaleString()} {cur}</span> },
    { key: 'status', label: t('customers.columns.status'), render: (v) => <StatusBadge kind="debt" value={v} /> },
    { key: 'createdAt', label: t('customers.columns.date'), render: (v) => new Date(v).toLocaleDateString() }
  ]
  return <Table columns={columns} data={debts} emptyTitle={t('customers.empty.debt_title')} emptyDescription={t('customers.empty.debt_desc')} />
}

function TradeInsTab({ tradeIns, t }) {
  const cur = useCurrency()
  const columns = [
    { key: 'brand', label: t('customers.columns.device'), render: (v, r) => `${v} ${r.model}` },
    { key: 'condition', label: t('customers.columns.condition'), render: (v) => v ? <StatusBadge kind="condition" value={v} /> : '—' },
    { key: 'appraisedValue', label: t('customers.columns.value'), render: (v) => `${Number(v).toLocaleString()} ${cur}` },
    { key: 'status', label: t('customers.columns.status'), render: (v) => <StatusBadge kind="tradein" value={v} /> },
    { key: 'createdAt', label: t('customers.columns.date'), render: (v) => new Date(v).toLocaleDateString() }
  ]
  return <Table columns={columns} data={tradeIns} emptyTitle={t('customers.empty.tradeins_title')} emptyDescription={t('customers.empty.tradeins_desc')} />
}
