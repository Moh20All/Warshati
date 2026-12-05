import { useTranslation } from 'react-i18next'

/**
 * The owner's tick boxes: what one account may do. Used for a user (Settings → Users) and for a repairman's
 * login (Repairmen). `groups` comes from the API ({ work: [...], manage: [...], sensitive: [...] }), so a new
 * permission shows up here without touching this file.
 */
export default function PermissionPicker({ groups, value, onChange }) {
  const { t } = useTranslation()
  const toggle = (key) => onChange(value.includes(key) ? value.filter(k => k !== key) : [...value, key])
  const toggleGroup = (keys) => {
    const allOn = keys.every(k => value.includes(k))
    onChange(allOn ? value.filter(k => !keys.includes(k)) : [...new Set([...value, ...keys])])
  }

  return (
    <div className="space-y-3">
      {Object.entries(groups || {}).map(([group, keys]) => {
        const allOn = keys.every(k => value.includes(k))
        return (
          <fieldset key={group}>
            <div className="flex items-center justify-between mb-1.5">
              <legend className="text-xs font-semibold text-muted-foreground uppercase tracking-[.04em] rtl:normal-case rtl:tracking-normal">{t(`perms.groups.${group}`)}</legend>
              <button type="button" onClick={() => toggleGroup(keys)} className="text-[11px] font-medium text-primary hover:underline cursor-pointer">
                {allOn ? t('perms.none', 'Close all') : t('perms.all', 'Allow all')}
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {keys.map(key => (
                <label key={key} className="flex gap-2 items-start p-2 rounded-md border border-border cursor-pointer has-[:checked]:border-primary has-[:checked]:bg-primary-soft">
                  <input type="checkbox" checked={value.includes(key)} onChange={() => toggle(key)} className="mt-0.5" />
                  <span>
                    <span className="block text-sm font-medium text-foreground">{t(`perms.${key}`)}</span>
                    <span className="block text-xs text-muted-foreground">{t(`perms.${key}_hint`)}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )
      })}
    </div>
  )
}
