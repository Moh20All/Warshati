// What each account may do. An owner can do everything. Every other account (a user, or a repairman's login)
// holds the list the owner ticked for it. This file is the only place the list lives: the routes check it,
// and the apps receive it (GET /api/users) to draw the tick boxes. Translated in the apps: perms.<key>
export const PERMISSION_GROUPS = {
  // Pages of the daily work (one key per tab)
  work: ['checkins', 'tickets', 'warranty', 'tradeins', 'pos', 'invoices', 'inventory', 'devices', 'customers', 'debts', 'expenses', 'daily_close'],
  // Pages only the owner had before
  manage: ['suppliers', 'repairmen', 'reports', 'activity'],
  // Actions inside those pages
  sensitive: ['inventory_edit', 'refunds', 'corrections', 'profit']
}
export const PERMISSIONS = Object.values(PERMISSION_GROUPS).flat()

// A user nobody set up yet keeps what staff could always do. A repairman's login starts with nothing more
// than his own repairs.
export const STAFF_DEFAULT = PERMISSION_GROUPS.work

// Not a tick box: every repairman's login has it. It opens the repairs given to him, and only those.
export const MY_REPAIRS = 'my_repairs'

// Older versions grouped Check-in/Tickets/Warranty under "repairs" and POS/Invoices under "sales".
// Expand those legacy names seamlessly when reading saved accounts or accepting older payloads.
const LEGACY_ALIASES = {
  repairs: ['checkins', 'tickets', 'warranty'],
  sales: ['pos', 'invoices']
}

function expandAliases(list) {
  const out = []
  for (const k of list) {
    if (LEGACY_ALIASES[k]) out.push(...LEGACY_ALIASES[k])
    else out.push(k)
  }
  return out
}

/** Clean list for saving: known keys only, null when nothing was sent */
export function cleanPermissions(list) {
  if (!Array.isArray(list)) return null
  const expanded = expandAliases(list)
  return PERMISSIONS.filter(p => expanded.includes(p))
}

/** What the tick boxes show for this account (a stored list, or the defaults) */
export function grantedTo(user) {
  if (user.role === 'OWNER') return PERMISSIONS
  let stored = null
  try { stored = cleanPermissions(JSON.parse(user.permissions)) } catch { /* never set */ }
  return stored ?? (user.repairmanId ? [] : STAFF_DEFAULT)
}

/** Everything the account may do right now */
export const permissionsOf = (user) => [...grantedTo(user), ...(user.repairmanId && user.role !== 'OWNER' ? [MY_REPAIRS] : [])]

/** can(req.user, 'pos', 'debts') — true with any one of them */
export const can = (user, ...keys) => !!user && (user.role === 'OWNER' || keys.some(k => user.perms?.includes(k)))

/** Sees only the repairs given to him (a repairman without the Tickets permission) */
export const ownRepairsOnly = (user) => !can(user, 'tickets') && can(user, MY_REPAIRS)

/** The account as the apps receive it */
export const publicUser = (u) => ({
  id: u.id, name: u.name, email: u.email, role: u.role, isActive: u.isActive,
  repairmanId: u.repairmanId || null, permissions: permissionsOf(u)
})
