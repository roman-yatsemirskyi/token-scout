import { Stack } from 'expo-router/stack'

import { useTheme } from '@/features/shell/data-access/use-theme'
import { ShellUiHeaderTitle } from '@/features/shell/ui/shell-ui-page-header'

export const unstable_settings = { initialRouteName: 'index' }

export default function ScoutLayout() {
  const { foregroundColor, navigationHeaderOptions, tintColor } = useTheme()

  return (
    <Stack screenOptions={{ gestureEnabled: true, ...navigationHeaderOptions }}>
      <Stack.Screen
        name="index"
        options={{
          headerTitle: () => (
            <ShellUiHeaderTitle
              foregroundColor={foregroundColor}
              icon="shield-checkmark-outline"
              tintColor={tintColor}
              title="Token Scout"
            />
          ),
          title: 'Token Scout',
        }}
      />
      <Stack.Screen name="report" options={{ title: 'Risk report' }} />
    </Stack>
  )
}
