import { useEffect, useState } from 'react'
import { AppState } from 'react-native'

// Current time that re-renders every `ms` (and right away when the app comes back to the foreground),
// so labels like "updated 2 min ago" stay true.
export function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms)
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') setNow(Date.now())
    })
    return () => {
      clearInterval(id)
      sub.remove()
    }
  }, [ms])
  return now
}
