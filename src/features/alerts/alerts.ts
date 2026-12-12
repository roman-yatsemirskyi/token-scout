import * as Notifications from 'expo-notifications'
import { Alert, Platform } from 'react-native'

import { fetchReport } from '@/features/scout/api'
import { assess, type ScoutReport, type Verdict } from '@/features/scout/risk'
import { updateWatch, watchlist, type WatchItem } from '@/features/scout/watchlist-store'

import { alertsEnabled, markAlerted, markPermissionAsked, permissionAsked, wasAlerted } from './alerts-store'

export const ALERTS_CHANNEL = 'watchlist-alerts'
export const SCORE_DROP = 10

const LABEL_RANK: Record<string, number> = { 'Looks OK': 0, 'Be careful': 1, 'High risk': 2 }

// Show alerts as a banner even when the app is open.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
})

export async function ensureAlertsChannel() {
  if (Platform.OS !== 'android') return
  await Notifications.setNotificationChannelAsync(ALERTS_CHANNEL, {
    importance: Notifications.AndroidImportance.HIGH,
    name: 'Watchlist alerts',
    description: 'When a starred token gets riskier',
  })
}

// Android 13+ shows the system prompt only after a channel exists, so create it first.
export async function requestAlertsPermission(): Promise<boolean> {
  await ensureAlertsChannel()
  const current = await Notifications.getPermissionsAsync()
  if (current.granted) return true
  if (!current.canAskAgain) return false
  const next = await Notifications.requestPermissionsAsync()
  return next.granted
}

// Called once, when the user stars the first token. Explains why before the system prompt appears.
export async function askPermissionOnFirstWatch() {
  if (permissionAsked()) return
  markPermissionAsked()
  try {
    if ((await Notifications.getPermissionsAsync()).granted) return
  } catch {
    return
  }
  Alert.alert(
    'Alerts for starred tokens',
    'Token Scout can re-check your watchlist in the background and notify you when a token gets riskier. Allow notifications?',
    [
      { style: 'cancel', text: 'Not now' },
      {
        onPress: () => {
          // ignore errors: the switch in Settings can ask again
          requestAlertsPermission().catch(() => undefined)
        },
        text: 'Allow',
      },
    ],
  )
}

export type Drop = { from: number; to: number; label: string }

// A drop worth an alert: score fell by >= 10, or the label got worse (Looks OK -> Be careful -> High risk).
// A Radar quick score is computed differently, so it is never used as the "before" value.
export function dropOf(item: WatchItem, v: Pick<Verdict, 'score' | 'label'>): Drop | null {
  if (item.quick || item.lastScore === null) return null
  const fell = item.lastScore - v.score >= SCORE_DROP
  const before = item.lastLabel ? LABEL_RANK[item.lastLabel] : undefined
  const worse = before !== undefined && LABEL_RANK[v.label] > before
  return fell || worse ? { from: item.lastScore, label: v.label, to: v.score } : null
}

async function notifyDrop(item: WatchItem, drop: Drop) {
  const key = `${drop.from}>${drop.to}|${drop.label}`
  if (wasAlerted(item.address, key)) return
  const perm = await Notifications.getPermissionsAsync()
  if (!perm.granted) return
  await ensureAlertsChannel()
  const name = item.symbol ?? `${item.address.slice(0, 4)}…${item.address.slice(-4)}`
  await Notifications.scheduleNotificationAsync({
    content: {
      body:
        drop.to < drop.from
          ? `Risk score fell by ${drop.from - drop.to}. Tap to see what changed.`
          : `Now rated ${drop.label}. Tap to see what changed.`,
      data: { address: item.address, kind: 'watchlist-drop' },
      title: `${name}: ${drop.from} → ${drop.to} · ${drop.label}`,
    },
    trigger: Platform.OS === 'android' ? { channelId: ALERTS_CHANNEL } : null,
  })
  markAlerted(item.address, key)
}

// Compares a fresh verdict with the stored one, alerts on a drop, then stores the new result.
// Used by both the background task and the manual "Re-check all".
export async function applyCheckResult(address: string, v: Pick<Verdict, 'score' | 'label'>) {
  const item = watchlist.get().find((w) => w.address === address)
  if (!item) return
  const drop = dropOf(item, v)
  if (drop && alertsEnabled.get()) {
    try {
      await notifyDrop(item, drop)
    } catch {
      // a failed notification must not block saving the result
    }
  }
  updateWatch(address, v.score, v.label)
}

// Re-checks the whole watchlist (background task). Returns how many tokens were checked.
export async function checkWatchlist(onReport?: (address: string, report: ScoutReport) => void) {
  const addresses = watchlist.get().map((w) => w.address)
  let checked = 0
  for (const address of addresses) {
    try {
      const report = await fetchReport(address)
      onReport?.(address, report)
      await applyCheckResult(address, assess(report))
      checked++
    } catch {
      // network / server error for one token: skip it, try again next run
    }
  }
  return checked
}
