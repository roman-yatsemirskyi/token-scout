import Ionicons from '@expo/vector-icons/Ionicons'
import { useStore } from '@nanostores/react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from 'heroui-native/button'
import { Card } from 'heroui-native/card'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Image, Pressable, Text, View } from 'react-native'

import { applyCheckResult } from '@/features/alerts/alerts'

import { fetchReport } from './api'
import { useMoney } from './currency'
import { assess, type Level } from './risk'
import { timeAgo } from './scout-feature-radar'
import { LEVEL_COLOR } from './scout-ui'
import { toggleWatch, watchlist, type WatchItem } from './watchlist-store'

const PARALLEL = 3

function levelOf(label: string | null): Level {
  if (label === 'High risk') return 'danger'
  if (label === 'Be careful') return 'warn'
  if (label === 'Looks OK') return 'ok'
  return 'unknown'
}

// Re-renders every 30 s so "checked 2 min ago" stays current.
function useNow(ms = 30_000) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(id)
  }, [ms])
  return now
}

export function ScoutFeatureWatchlist({ onOpen }: { onOpen: (address: string) => void }) {
  const list = useStore(watchlist)
  const money = useMoney()
  const queryClient = useQueryClient()
  const now = useNow()
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [failed, setFailed] = useState(0)

  async function recheckAll() {
    const addresses = watchlist.get().map((w) => w.address)
    if (!addresses.length) return
    setFailed(0)
    setProgress({ done: 0, total: addresses.length })
    let next = 0
    let done = 0
    let errors = 0
    const worker = async () => {
      while (next < addresses.length) {
        const address = addresses[next++]
        try {
          const report = await fetchReport(address)
          queryClient.setQueryData(['scout-report', address], report)
          const v = assess(report, new Date(), money.format)
          // Same comparison as the background task: alerts on a drop of >= 10 or a worse rating.
          await applyCheckResult(address, v)
        } catch {
          errors++
        }
        done++
        setProgress({ done, total: addresses.length })
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(PARALLEL, addresses.length) }, worker))
    } finally {
      setFailed(errors)
      setProgress(null)
    }
  }

  const lastChecked = list.reduce<number | null>(
    (m, w) => (w.checkedAt && (!m || w.checkedAt > m) ? w.checkedAt : m),
    null,
  )

  return (
    <View className="gap-2">
      <View className="flex-row items-center justify-between">
        <Text className="text-sm font-semibold uppercase text-neutral-500">Watchlist</Text>
        {list.length ? <Text className="text-xs text-neutral-500">checked {timeAgo(lastChecked, now)}</Text> : null}
      </View>

      {list.length === 0 ? (
        <Card className="flex-row items-center gap-3 p-3">
          <Ionicons color="#A3A3A3" name="star-outline" size={22} />
          <Text className="flex-1 text-sm text-neutral-500">
            Star a token in its report or in Radar to watch it here.
          </Text>
        </Card>
      ) : (
        <>
          {list.map((w) => (
            <WatchRow item={w} key={w.address} now={now} onOpen={() => onOpen(w.address)} />
          ))}
          <Button isDisabled={!!progress} onPress={() => void recheckAll()} variant="outline">
            {progress ? `Checking ${progress.done}/${progress.total}…` : 'Re-check all'}
          </Button>
          {progress ? <ActivityIndicator /> : null}
          {failed ? (
            <Text className="text-center text-xs text-red-600">
              {failed} of {list.length} could not be checked. Try again in a minute.
            </Text>
          ) : null}
        </>
      )}
    </View>
  )
}

function WatchRow({ item, now, onOpen }: { item: WatchItem; now: number; onOpen: () => void }) {
  const level = levelOf(item.lastLabel)
  const color = LEVEL_COLOR[level]
  const prev = item.prevScore
  const last = item.lastScore
  const changed = prev !== null && last !== null && prev !== last
  const better = changed && last! > prev!
  const changeColor = better ? LEVEL_COLOR.ok : LEVEL_COLOR.danger

  return (
    <Pressable accessibilityRole="button" onPress={onOpen}>
      <Card className="flex-row items-center gap-3 p-3">
        {item.image ? (
          <Image className="h-9 w-9 rounded-full bg-neutral-200 dark:bg-neutral-800" source={{ uri: item.image }} />
        ) : (
          <Ionicons color={color} name="shield-checkmark" size={26} />
        )}
        <View className="flex-1">
          <Text className="font-semibold text-neutral-900 dark:text-white" numberOfLines={1}>
            {item.symbol ?? 'Unknown'}
            {item.name ? <Text className="text-sm font-normal text-neutral-500"> {item.name}</Text> : null}
          </Text>
          <Text className="text-xs text-neutral-500" numberOfLines={1}>
            {item.lastLabel ?? 'Not checked yet'} · {item.checkedAt ? timeAgo(item.checkedAt, now) : 'never checked'}
          </Text>
        </View>
        {changed ? (
          <View className="flex-row items-center gap-1">
            <Ionicons color={changeColor} name={better ? 'arrow-up' : 'arrow-down'} size={14} />
            <Text className="text-sm font-semibold" style={{ color: changeColor }}>
              {prev} → {last}
            </Text>
          </View>
        ) : null}
        <View
          className="min-w-12 items-center rounded-full px-2 py-1"
          style={{ backgroundColor: `${color}22`, borderColor: color, borderWidth: 1.5 }}
        >
          <Text className="font-bold" style={{ color }}>
            {last ?? '–'}
          </Text>
        </View>
        <Pressable
          accessibilityLabel="Remove from watchlist"
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => toggleWatch(item)}
        >
          <Ionicons color="#F59E0B" name="star" size={20} />
        </Pressable>
      </Card>
    </Pressable>
  )
}
