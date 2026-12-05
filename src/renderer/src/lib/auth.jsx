import { createContext, useContext, useState, useEffect } from 'react'
import api from './api'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
    const [user, setUser] = useState(null)
    const [token, setToken] = useState(localStorage.getItem('warshati_token'))
    const [loading, setLoading] = useState(true)

    useEffect(() => {
        if (!token) {
            setLoading(false)
            return
        }
        let lastSync = 0
        const syncMe = () => {
            lastSync = Date.now()
            return api.get('/auth/me')
                .then(res => {
                    setUser(res.data.user)
                    localStorage.setItem('warshati_user', JSON.stringify(res.data.user))
                })
                .catch(() => {
                    // Token invalid or user deactivated, clear everything
                    localStorage.removeItem('warshati_token')
                    localStorage.removeItem('warshati_user')
                    setToken(null)
                    setUser(null)
                })
        }
        syncMe().finally(() => setLoading(false))

        // Immediately sync permissions if an API call returns 403 or when window regains focus
        const onForbidden = () => syncMe()
        const onFocus = () => { if (Date.now() - lastSync > 5000) syncMe() }
        window.addEventListener('warshati:forbidden', onForbidden)
        window.addEventListener('focus', onFocus)
        return () => {
            window.removeEventListener('warshati:forbidden', onForbidden)
            window.removeEventListener('focus', onFocus)
        }
    }, [token])

    const login = async (email, password) => {
        const res = await api.post('/auth/login', { email, password })
        const { token: newToken, user: userData } = res.data
        localStorage.setItem('warshati_token', newToken)
        localStorage.setItem('warshati_user', JSON.stringify(userData))
        setToken(newToken)
        setUser(userData)
        return userData
    }

    const logout = () => {
        localStorage.removeItem('warshati_token')
        localStorage.removeItem('warshati_user')
        setToken(null)
        setUser(null)
    }

    // What this account may do: an owner everything, anyone else the list the owner ticked for it (it comes
    // with the sign-in). The API checks the same list; here it only decides what the screens show.
    const can = (...keys) => user?.role === 'OWNER' || keys.some(k => user?.permissions?.includes(k))

    const value = {
        user,
        token,
        loading,
        login,
        logout,
        isAuthenticated: !!token && !!user,
        isOwner: user?.role === 'OWNER',
        can,
        // A repairman's login without the Tickets permission: he works on the repairs given to him
        ownRepairsOnly: !can('tickets') && can('my_repairs')
    }

    return (
        <AuthContext.Provider value={value}>
            {children}
        </AuthContext.Provider>
    )
}

export function useAuth() {
    const context = useContext(AuthContext)
    if (!context) {
        throw new Error('useAuth must be used within an AuthProvider')
    }
    return context
}
