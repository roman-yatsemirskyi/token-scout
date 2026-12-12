import { atom } from 'nanostores'
import { createMMKV } from 'react-native-mmkv'

// Watchlist: tokens the user starred. Persisted on the device (MMKV), never sent anywhere.
// lastScore/lastLabel = result of the latest check; prevScore = the check before it (to show "78 → 41").
export type WatchItem = {
  address: string
  symbol: string | null
  name: string | null
  image: string | null
  lastScore: number | null
  lastLabel: string | null
  prevScore: number | null
  checkedAt: number | null
  addedAt: number
  quick?: boolean // lastScore is a Radar quick score, not a full report score
}

const storage = createMMKV({ id: 'token-scout-watchlist' })
const KEY = 'watchlist.v1'

function load(): WatchItem[] {
  try {
    const raw = storage.getString(KEY)
    return raw ? (JSON.parse(raw) as WatchItem[]) : []
  } catch {
    return []
  }
}

export const watchlist = atom<WatchItem[]>(load())
watchlist.listen((v) => storage.set(KEY, JSON.stringify(v)))

export function isWatched(address: string) {
  return watchlist.get().some((w) => w.address === address)
}

export function toggleWatch(
  item: Pick<WatchItem, 'address' | 'symbol' | 'name' | 'image'> & { score?: number; label?: string; quick?: boolean },
) {
  const list = watchlist.get()
  if (list.some((w) => w.address === item.address)) {
    watchlist.set(list.filter((w) => w.address !== item.address))
    return false
  }
  watchlist.set(
    [
      {
        address: item.address,
        symbol: item.symbol,
        name: item.name,
        image: item.image,
        lastScore: item.score ?? null,
        lastLabel: item.label ?? null,
        prevScore: null,
        checkedAt: item.score !== undefined ? Date.now() : null,
        addedAt: Date.now(),
        quick: item.quick ?? false,
      },
      ...list,
    ].slice(0, 50),
  )
  return true
}

// Record a fresh check result; keeps the previous score so the UI can show the change.
export function updateWatch(address: string, score: number, label: string) {
  const list = watchlist.get()
  const i = list.findIndex((w) => w.address === address)
  if (i < 0) return
  const w = list[i]
  // A Radar quick score is computed differently, so it is not a fair 'before' value: drop it on the first full check.
  const changed = !w.quick && w.lastScore !== score
  const next = {
    ...w,
    prevScore: changed ? w.lastScore : w.quick ? null : w.prevScore,
    lastScore: score,
    lastLabel: label,
    checkedAt: Date.now(),
    quick: false,
  }
  watchlist.set([...list.slice(0, i), next, ...list.slice(i + 1)])
}

// Test helper for watchlist alerts: overwrite the stored result so the next check sees a drop.
// Reached only through the hidden deep link token-scout://settings/alert-test (see the 08-native report).
export function setWatchBaseline(address: string, score: number, label: string) {
  const list = watchlist.get()
  const i = list.findIndex((w) => w.address === address)
  if (i < 0) return false
  const next = { ...list[i], lastScore: score, lastLabel: label, prevScore: null, quick: false }
  watchlist.set([...list.slice(0, i), next, ...list.slice(i + 1)])
  return true
}
