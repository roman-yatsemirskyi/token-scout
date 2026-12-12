import { Stack } from 'expo-router/stack'

import { useTheme } from '@/features/shell/data-access/use-theme'
import { ShellUiHeaderTitle } from '@/features/shell/ui/shell-ui-page-header'

export const unstable_settings = { initialRouteName: 'index' }

export default function RadarLayout() {
  const { foregroundColor, navigationHeaderOptions, tintColor } = useTheme()

  return (
    <Stack screenOptions={{ gestureEnabled: true, ...navigationHeaderOptions }}>
      <Stack.Screen
        name="index"
        options={{
          headerTitle: () => (
            <ShellUiHeaderTitle
              foregroundColor={foregroundColor}
              icon="pulse-outline"
              tintColor={tintColor}
              title="Radar"
            />
          ),
          title: 'Radar',
        }}
      />
      <Stack.Screen name="token" options={{ title: 'Risk report' }} />
    </Stack>
  )
}
