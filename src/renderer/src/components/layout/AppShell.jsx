import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import api from '../../lib/api'
import Sidebar from './Sidebar'
import Header from './Header'
import i18n from '../../i18n'
import { useCurrency } from '../../lib/currency'
import { useHotkeys, focusPageSearch } from '../../lib/hotkeys'
import { useAuth } from '../../lib/auth'
import CatalogImagesPrompt from '../CatalogImagesPrompt'
import AccessoryPhotosPrompt from '../AccessoryPhotos'
import WhatsNewPrompt from '../WhatsNew'
import ShortcutsHelp from '../ShortcutsHelp'

export default function AppShell({ children }) {
    // Keep {{currency}} in translations in sync with the store's currency (before pages render)
    i18n.options.interpolation.defaultVariables.currency = useCurrency()
    const navigate = useNavigate()
    const { can } = useAuth()
    const [help, setHelp] = useState(false)
    const { data: store } = useQuery({ queryKey: ['store'], queryFn: () => api.get('/store').then(r => r.data.store) })

    // App-wide shortcuts (only active for tabs the user may open)
    useHotkeys({
        F2: () => { if (can('pos')) navigate('/sales/pos') },
        F3: () => { if (can('tickets')) navigate('/repairs/tickets/new') },
        F4: () => { if (store?.featCheckIn !== false && can('checkins')) navigate('/repairs/checkins?new=1') },
        F6: () => { if (can('tickets', 'my_repairs')) navigate('/repairs/tickets') },
        F7: () => { if (can('inventory', 'inventory_edit')) navigate('/inventory') },
        F8: () => { if (can('debts')) navigate('/finance/debts') },
        F9: () => { if (can('daily_close')) navigate('/finance/daily-close') },
        'Ctrl+K': focusPageSearch
    })
    // F1 also works over a dialog, so it can close the help window it opened
    useHotkeys({ F1: () => setHelp((h) => !h) }, { whenModal: true })

    const hiddenShortcuts = [
        ...(!can('pos') ? ['F2'] : []),
        ...(!can('tickets') ? ['F3'] : []),
        ...(store?.featCheckIn === false || !can('checkins') ? ['F4'] : []),
        ...(!can('tickets', 'my_repairs') ? ['F6'] : []),
        ...(!can('inventory', 'inventory_edit') ? ['F7'] : []),
        ...(!can('debts') ? ['F8'] : []),
        ...(!can('daily_close') ? ['F9'] : [])
    ]

    return (
        <div className="flex h-screen overflow-hidden bg-background">
            <Sidebar onShowShortcuts={() => setHelp(true)} />
            <div className="flex flex-col flex-1 overflow-hidden">
                <Header />
                <main className="flex-1 overflow-y-auto p-6">
                    {children}
                </main>
                <CatalogImagesPrompt />
                <AccessoryPhotosPrompt />
                <WhatsNewPrompt />
            </div>
            <ShortcutsHelp open={help} onClose={() => setHelp(false)} hide={hiddenShortcuts} />
        </div>
    )
}
