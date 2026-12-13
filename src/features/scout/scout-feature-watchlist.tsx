import Ionicons from '@expo/vector-icons/Ionicons'
import { useStore } from '@nanostores/react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from 'heroui-native/button'
import { Card } from 'heroui-native/card'
import { useState } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'

import { applyCheckResult } from '@/features/alerts/alerts'

import { fetchReport, friendlyError, NO_INTERNET } from './api'
import { useMoney } from './currency'
import { assess, type Level } from './risk'
import { timeAgo } from './scout-feature-radar'
import { LEVEL_COLOR, ScoutUiAttribution, ScoutUiFakeTag, ScoutUiTokenAvatar, secondName } from './scout-ui'
import { useNow } from './use-now'
import { toggleWatch, watchlist, type WatchItem } from './watchlist-store'

const PARALLEL = 3

function levelOf(label: string | null): Level {
  if (label === 'High risk') return 'danger'
  if (label === 'Be careful') return 'warn'
  if (label === 'Looks OK') return 'ok'
  return 'unknown'
}

export function ScoutFeatureWatchlist({ onOpen }: { onOpen: (address: string) => void }) {
  const list = useStore(watchlist)
  const money = useMoney()
  const queryClient = useQueryClient()
  const now = useNow()
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [failed, setFailed] = useState<{ count: number; offline: boolean; total: number } | null>(null)

  async function recheckAll() {
    const addresses = watchlist.get().map((w) => w.address)
    if (!addresses.length) return
    setFailed(null)
    setProgress({ done: 0, total: addresses.length })
    let next = 0
    let done = 0
    let errors = 0
    let offline = false
    const worker = async () => {
      while (next < addresses.length) {
        const address = addresses[next++]
        try {
          const report = await fetchReport(address)
          queryClient.setQueryData(['scout-report', address], report)
          const v = assess(report, new Date(), money.format)
          // Same comparison as the background task: alerts on a drop of >= 10 or a worse rating.
          await applyCheckResult(address, v, report)
        } catch (error) {
          errors++
          if (friendlyError(error) === NO_INTERNET) offline = true
        }
        done++
        setProgress({ done, total: addresses.length })
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(PARALLEL, addresses.length) }, worker))
    } finally {
      setFailed(errors ? { count: errors, offline, total: addresses.length } : null)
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
          <ScoutUiAttribution />
          {failed ? (
            <Text className="text-center text-xs text-red-600">
              {failed.offline
                ? `${failed.count} of ${failed.total} could not be checked: no internet connection.`
                : `${failed.count} of ${failed.total} could not be checked. Try again in a minute.`}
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
        <ScoutUiTokenAvatar image={item.image} seed={item.address} size={36} symbol={item.symbol} />
        <View className="flex-1">
          <View className="flex-row items-center gap-1.5">
            <Text className="shrink font-semibold text-neutral-900 dark:text-white" numberOfLines={1}>
              {item.symbol ?? 'Unknown'}
              {secondName(item.symbol, item.name) ? (
                <Text className="text-sm font-normal text-neutral-500"> {item.name}</Text>
              ) : null}
            </Text>
            {item.fake ? <ScoutUiFakeTag /> : null}
          </View>
          <Text className="text-xs text-neutral-500" numberOfLines={1}>
            {item.lastLabel ?? 'Not checked yet'} · {item.checkedAt ? timeAgo(item.checkedAt, now) : 'never checked'}
          </Text>
          {item.exits?.length ? (
            <Text className="text-xs font-semibold" numberOfLines={1} style={{ color: LEVEL_COLOR.danger }}>
              🚨 {item.exits[0].events[0]?.title} · {timeAgo(item.exits[0].at, now)}
            </Text>
          ) : item.insiders ? (
            <Text className="text-xs text-neutral-500" numberOfLines={1}>
              🛡 Insider Exit Alarm on
            </Text>
          ) : null}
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
