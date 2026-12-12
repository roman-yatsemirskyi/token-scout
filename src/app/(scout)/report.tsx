import Ionicons from '@expo/vector-icons/Ionicons'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { Pressable } from 'react-native'

import { ScoutFeatureReport } from '@/features/scout/scout-feature-report'
import { useTheme } from '@/features/shell/data-access/use-theme'

export default function Report() {
  const { address } = useLocalSearchParams<{ address: string }>()
  const router = useRouter()
  const { tintColor } = useTheme()
  // Decide at press time, not during render: the navigation state read while this screen first renders can
  // still be the one before the push, which made a normal visit look like a cold start (QA 12, bug B2).
  // Normal visit → pop back to the screen below. Opened from Share / a notification / a deep link with
  // nothing below it in this stack → go to the Scout home instead.
  function goBack() {
    if (router.canDismiss()) router.back()
    else router.replace('/')
  }
  return (
    <>
      <Stack.Screen
        options={{
          headerLeft: () => (
            <Pressable
              accessibilityLabel="Back"
              accessibilityRole="button"
              hitSlop={12}
              onPress={goBack}
              style={{ marginRight: 16 }}
            >
              <Ionicons color={tintColor} name="arrow-back" size={24} />
            </Pressable>
          ),
        }}
      />
      <ScoutFeatureReport address={String(address ?? '')} />
    </>
  )
}
