import Ionicons from '@expo/vector-icons/Ionicons'
import { router, Stack, useLocalSearchParams, useNavigation } from 'expo-router'
import { Pressable } from 'react-native'

import { ScoutFeatureReport } from '@/features/scout/scout-feature-report'
import { useTheme } from '@/features/shell/data-access/use-theme'

export default function Report() {
  const { address } = useLocalSearchParams<{ address: string }>()
  const navigation = useNavigation()
  const { tintColor } = useTheme()
  // Opened from Share / a notification / a deep link on cold start: nothing to go back to → offer a way home.
  // canGoBack() also looks at parent navigators (tabs), so check this stack itself: report is its first screen.
  const orphan = (navigation.getState()?.index ?? 0) === 0
  return (
    <>
      {orphan ? (
        <Stack.Screen
          options={{
            headerLeft: () => (
              <Pressable accessibilityLabel="Back to Token Scout" hitSlop={12} onPress={() => router.replace('/')} style={{ marginRight: 16 }}>
                <Ionicons color={tintColor} name="arrow-back" size={24} />
              </Pressable>
            ),
          }}
        />
      ) : null}
      <ScoutFeatureReport address={String(address ?? '')} />
    </>
  )
}
