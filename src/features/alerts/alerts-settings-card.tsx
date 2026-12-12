import Ionicons from '@expo/vector-icons/Ionicons'
import { useStore } from '@nanostores/react'
import { Card } from 'heroui-native/card'
import { useState } from 'react'
import { Linking, Switch, Text, View } from 'react-native'

import { useTheme } from '@/features/shell/data-access/use-theme'

import { requestAlertsPermission } from './alerts'
import { alertsEnabled } from './alerts-store'

export function AlertsSettingsCard() {
  const { tintColor } = useTheme()
  const enabled = useStore(alertsEnabled)
  const [blocked, setBlocked] = useState(false)

  async function onChange(next: boolean) {
    alertsEnabled.set(next)
    if (!next) {
      setBlocked(false)
      return
    }
    const granted = await requestAlertsPermission().catch(() => false)
    setBlocked(!granted)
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
        Re-checks your starred tokens in the background (about every 15 minutes, when Android allows) and notifies
        you if a score drops by 10 or more or the rating gets worse.
      </Card.Description>
      {blocked ? (
        <Text className="text-sm text-red-600" onPress={() => void Linking.openSettings()}>
          Notifications are blocked for Token Scout. Tap to open system settings.
        </Text>
      ) : null}
    </Card>
  )
}
