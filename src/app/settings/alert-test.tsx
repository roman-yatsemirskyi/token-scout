import { useLocalSearchParams } from 'expo-router'
import { useEffect } from 'react'
import { Text } from 'react-native'

import { forgetAlerted } from '@/features/alerts/alerts-store'
import { setWatchBaseline, watchlist } from '@/features/scout/watchlist-store'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'

// Hidden test screen for watchlist alerts, opened only by adb:
//   adb shell am start -a android.intent.action.VIEW -d "token-scout://settings/alert-test?score=99"
// It pretends the last check of a watched token gave `score` (default 99, "Looks OK"),
// so the next background run or "Re-check all" sees a drop and sends an alert.
export default function AlertTest() {
  const { address, score } = useLocalSearchParams<{ address?: string; score?: string }>()
  const list = watchlist.get()
  const target = address ? list.find((w) => w.address === address) : list[0]
  const fake = Math.max(0, Math.min(100, Number(score ?? 99) || 99))
  const targetAddress = target?.address

  useEffect(() => {
    if (!targetAddress) return
    setWatchBaseline(targetAddress, fake, 'Looks OK')
    forgetAlerted(targetAddress)
  }, [targetAddress, fake])

  const result = !target
    ? address
      ? `Token ${address} is not in the watchlist.`
      : 'The watchlist is empty: star a token first.'
    : `${target.symbol ?? target.address}: stored score set to ${fake} (Looks OK).\n\n` +
      'Now send the app to the background (Home) and run the background job with adb, or press "Re-check all" on the Scout tab.'

  return (
    <ShellUiPage>
      <Text className="text-base text-neutral-900 dark:text-white">{result}</Text>
    </ShellUiPage>
  )
}
