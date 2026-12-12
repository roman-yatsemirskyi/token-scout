import Ionicons from '@expo/vector-icons/Ionicons'
import * as Clipboard from 'expo-clipboard'
import { useEffect, useRef, useState } from 'react'
import { AppState, Pressable, Text, View } from 'react-native'
import { createMMKV } from 'react-native-mmkv'

import { useTheme } from '@/features/shell/data-access/use-theme'
import { ellipsify } from '@/features/wallet/util/ellipsify'

import { extractAddress } from './api'

// Copied a token address in Telegram, X or a DEX? Coming back to Token Scout offers to check it in one tap.
// The clipboard is read only on this device, only while Scout is open, and nothing is sent until you tap "Check".
// Each address is offered once: after "Check" or "x" it is not offered again, even after a restart
// (the last 50 offered addresses are remembered on this device only).
const storage = createMMKV({ id: 'token-scout-clipboard' })
const KEY = 'offered.v1'
const offered = new Set<string>(loadOffered())

function loadOffered(): string[] {
  try {
    const raw = storage.getString(KEY)
    return raw ? (JSON.parse(raw) as string[]) : []
  } catch {
    return []
  }
}

function rememberOffered(address: string) {
  offered.add(address)
  try {
    storage.set(KEY, JSON.stringify([...offered].slice(-50)))
  } catch {
    // storage unavailable: still not offered again in this session
  }
}

export function ScoutFeatureClipboard({ onOpen }: { onOpen: (address: string) => void }) {
  const { tintColor } = useTheme()
  const [address, setAddress] = useState<string | null>(null)
  const busy = useRef(false)

  useEffect(() => {
    let alive = true
    let timers: ReturnType<typeof setTimeout>[] = []
    async function readOnce() {
      try {
        if (!(await Clipboard.hasStringAsync())) return false
        const text = await Clipboard.getStringAsync()
        if (!text) return false // no focus yet: Android returns an empty string
        const found = extractAddress(text)
        if (alive && found && !offered.has(found)) setAddress(found)
        return true
      } catch {
        return false // clipboard unavailable: the paste field still works
      }
    }
    // Android 10+ lets an app read the clipboard only once its window has focus, which comes a moment
    // after the app becomes "active": try a few times instead of once.
    function look() {
      if (busy.current) return
      busy.current = true
      timers.forEach(clearTimeout)
      let left = 3
      timers = [400, 1200, 2500].map((ms) =>
        setTimeout(() => {
          void readOnce().then((done) => {
            left -= 1
            if (done || left === 0) {
              timers.forEach(clearTimeout)
              busy.current = false
            }
          })
        }, ms),
      )
    }
    look()
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') look()
    })
    return () => {
      alive = false
      timers.forEach(clearTimeout)
      sub.remove()
    }
  }, [])

  if (!address) return null

  function done() {
    if (address) rememberOffered(address)
    setAddress(null)
  }

  return (
    <View
      className="flex-row items-center gap-3 rounded-2xl border p-3"
      style={{ backgroundColor: `${tintColor}12`, borderColor: tintColor }}
    >
      <Ionicons color={tintColor} name="clipboard-outline" size={22} />
      <View className="flex-1">
        <Text className="font-semibold text-neutral-900 dark:text-white">Check the address you copied?</Text>
        <Text className="text-xs text-neutral-500">{ellipsify(address, 6)}</Text>
      </View>
      <Pressable
        accessibilityRole="button"
        className="rounded-full px-4 py-2"
        onPress={() => {
          const a = address
          done()
          onOpen(a)
        }}
        style={{ backgroundColor: tintColor }}
      >
        <Text className="font-semibold text-white">Check</Text>
      </Pressable>
      <Pressable accessibilityLabel="Dismiss" accessibilityRole="button" hitSlop={10} onPress={done}>
        <Ionicons color="#9CA3AF" name="close" size={20} />
      </Pressable>
    </View>
  )
}
