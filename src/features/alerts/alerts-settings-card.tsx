import Ionicons from '@expo/vector-icons/Ionicons'
import { useStore } from '@nanostores/react'
import { Card } from 'heroui-native/card'
import * as Notifications from 'expo-notifications'
import { useEffect, useState } from 'react'
import { AppState, Linking, Switch, Text, View } from 'react-native'

import { useTheme } from '@/features/shell/data-access/use-theme'

import { requestAlertsPermission } from './alerts'
import { alertsEnabled } from './alerts-store'

export function AlertsSettingsCard() {
  const { tintColor } = useTheme()
  const enabled = useStore(alertsEnabled)
  // Real permission state, read on open and whenever the user comes back (e.g. from system settings):
  // the switch alone said "on" even after "Don't allow" (QA 12, bug B4).
  const [perm, setPerm] = useState<{ granted: boolean; canAskAgain: boolean } | null>(null)
  const blocked = enabled && perm !== null && !perm.granted

  useEffect(() => {
    let alive = true
    const refresh = () => {
      Notifications.getPermissionsAsync()
        .then((p) => alive && setPerm({ canAskAgain: p.canAskAgain, granted: p.granted }))
        .catch(() => undefined)
    }
    refresh()
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') refresh()
    })
    return () => {
      alive = false
      sub.remove()
    }
  }, [])

  async function onChange(next: boolean) {
    alertsEnabled.set(next)
    if (!next) return
    await askAgain()
  }

  async function askAgain() {
    const granted = await requestAlertsPermission().catch(() => false)
    const p = await Notifications.getPermissionsAsync().catch(() => null)
    setPerm({ canAskAgain: p?.canAskAgain ?? false, granted })
  }

  return (
    <Card className="gap-2 p-5">
      <View className="flex-row items-center gap-2">
        <Ionicons color={tintColor} name="notifications-outline" size={22} />
        <Card.Title className="flex-1 text-xl font-bold">Watchlist alerts</Card.Title>
        <Switch
          accessibilityLabel="Watchlist alerts"
          onValueChange={(v) => void onChange(v)}
          thumbColor={enabled ? tintColor : undefined}
          trackColor={{ true: `${tintColor}66` }}
          value={enabled}
        />
      </View>
      <Card.Description className="leading-relaxed">
        Re-checks your starred tokens in the background (about every 15 minutes, when Android allows) and notifies you
        if a score drops by 10+ points or its rating gets worse.
      </Card.Description>
      {blocked ? (
        <Text
          accessibilityRole="button"
          className="text-sm text-red-600"
          onPress={() => void (perm?.canAskAgain ? askAgain() : Linking.openSettings())}
        >
          {perm?.canAskAgain
            ? 'Notifications are not allowed yet, so alerts cannot arrive. Tap to allow.'
            : 'Notifications are blocked for Token Scout, so alerts cannot arrive. Tap to open system settings.'}
        </Text>
      ) : null}
    </Card>
  )
}
