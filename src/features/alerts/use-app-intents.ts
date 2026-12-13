import { useStore } from '@nanostores/react'
import * as Notifications from 'expo-notifications'
import { useRootNavigationState, useRouter } from 'expo-router'
import { useShareIntent } from 'expo-share-intent'
import { useEffect, useRef } from 'react'
import { Alert } from 'react-native'

import { watchlist } from '@/features/scout/watchlist-store'

import { addressFromSharedText } from './address-from-text'
import { askPermissionOnFirstWatch } from './alerts'
import { alertsEnabled } from './alerts-store'
import { syncWatchlistTask } from './background-task'

function useNavigationReady() {
  return !!useRootNavigationState()?.key
}

// "Share" from Chrome, X, a wallet, ... -> Token Scout opens the risk report for the address in the shared text.
export function useShareToReport() {
  const router = useRouter()
  const ready = useNavigationReady()
  const { hasShareIntent, shareIntent, resetShareIntent } = useShareIntent({ resetOnBackground: true })

  useEffect(() => {
    if (!ready || !hasShareIntent) return
    const text = [shareIntent.text, shareIntent.webUrl, shareIntent.meta?.title].filter(Boolean).join(' ')
    const address = addressFromSharedText(text)
    resetShareIntent()
    if (address) {
      router.push({ params: { address }, pathname: '/report' })
    } else {
      Alert.alert(
        'No token address found',
        'Token Scout needs a Solana token address. Share a link from DEX Screener, pump.fun, Jupiter, Solscan, Birdeye, or GeckoTerminal, or an X post that contains the address.',
      )
    }
  }, [ready, hasShareIntent, shareIntent, resetShareIntent, router])
}

// Tap on a watchlist alert -> the report for that token (works from a cold start too).
export function useAlertTaps() {
  const router = useRouter()
  const ready = useNavigationReady()
  const response = Notifications.useLastNotificationResponse()
  const handled = useRef<string | null>(null)

  useEffect(() => {
    if (!ready || !response) return
    const id = response.notification.request.identifier
    if (handled.current === id) return
    handled.current = id
    const address = response.notification.request.content.data?.address
    if (typeof address === 'string' && address) {
      router.push({ params: { address }, pathname: '/report' })
    }
    void Notifications.clearLastNotificationResponseAsync().catch(() => undefined)
  }, [ready, response, router])
}

// Keeps the background task in sync with the Settings switch and asks for the notification
// permission (Android 13+) the first time a token is starred.
export function useWatchlistAlerts() {
  const enabled = useStore(alertsEnabled)

  // Registering the background task touches native storage: do it after the first frame, not during the cold start
  // (judge 6, 13.12: "isn't responding" dialog on the first launch).
  useEffect(() => {
    const id = setTimeout(() => void syncWatchlistTask(enabled), 2500)
    return () => clearTimeout(id)
  }, [enabled])

  useEffect(() => {
    return watchlist.listen((next, prev) => {
      if (next.length > (prev?.length ?? 0) && alertsEnabled.get()) void askPermissionOnFirstWatch()
    })
  }, [])
}
