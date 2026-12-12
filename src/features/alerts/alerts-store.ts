import { atom } from 'nanostores'
import { createMMKV } from 'react-native-mmkv'

// Watchlist alerts settings, kept on the device only.
const storage = createMMKV({ id: 'token-scout-alerts' })

const ENABLED = 'alerts.enabled'
const ASKED = 'alerts.permissionAsked'
const ALERTED = 'alerts.alerted.v1'

// On by default; the user can turn it off in Settings.
export const alertsEnabled = atom<boolean>(storage.getBoolean(ENABLED) ?? true)
alertsEnabled.listen((v) => storage.set(ENABLED, v))

export function permissionAsked() {
  return storage.getBoolean(ASKED) ?? false
}

export function markPermissionAsked() {
  storage.set(ASKED, true)
}

// Last change we notified about, per token: "70>46|High risk". Prevents a second alert for the same change
// (for example when the background check and a manual "Re-check all" see the same drop).
function loadAlerted(): Record<string, string> {
  try {
    const raw = storage.getString(ALERTED)
    return raw ? (JSON.parse(raw) as Record<string, string>) : {}
  } catch {
    return {}
  }
}

export function wasAlerted(address: string, key: string) {
  return loadAlerted()[address] === key
}

export function markAlerted(address: string, key: string) {
  storage.set(ALERTED, JSON.stringify({ ...loadAlerted(), [address]: key }))
}

export function forgetAlerted(address: string) {
  const all = loadAlerted()
  delete all[address]
  storage.set(ALERTED, JSON.stringify(all))
}
