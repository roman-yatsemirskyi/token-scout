import { useEffect, useRef } from 'react'
import { Platform, Vibration } from 'react-native'

import type { Verdict } from './risk'

// Feel the verdict before reading it: one vibration when the report first shows a result.
// Built-in Vibration (VIBRATE permission is already in the manifest), so no extra native module.
// Android patterns are [wait, buzz, wait, buzz, ...] in ms, modelled on the notification haptics
// (error = three firm pulses, warning = two short ones, success = a light double tap).
const PATTERN: Record<Verdict['label'], number[]> = {
  'Be careful': [0, 40, 110, 40],
  'High risk': [0, 90, 70, 90, 70, 160],
  'Looks OK': [0, 25, 80, 35],
}

export function useVerdictHaptics(key: string, label: Verdict['label'] | undefined) {
  // Address the last vibration was for: once per opened report, not on re-renders or re-checks.
  const done = useRef<string | null>(null)
  useEffect(() => {
    if (!label || done.current === key) return
    done.current = key
    if (Platform.OS === 'android') Vibration.vibrate(PATTERN[label])
    else if (label === 'High risk') Vibration.vibrate() // iOS: fixed-length buzz only, keep it for danger
  }, [key, label])
  useEffect(() => () => Vibration.cancel(), [])
}
