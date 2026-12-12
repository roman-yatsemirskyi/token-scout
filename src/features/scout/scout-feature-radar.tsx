import Ionicons from '@expo/vector-icons/Ionicons'
import { useStore } from '@nanostores/react'
import { useQuery } from '@tanstack/react-query'
import { useIsFocused, useRouter } from 'expo-router'
import { Button } from 'heroui-native/button'
import { Card } from 'heroui-native/card'
import { useEffect, useState } from 'react'
import { AppState, FlatList, Image, Linking, Pressable, RefreshControl, Text, View } from 'react-native'

import { useTheme } from '@/features/shell/data-access/use-theme'

import { SCOUT_API } from './api'
import { useMoney } from './currency'
import { LEVEL_COLOR } from './scout-ui'
import { toggleWatch, watchlist } from './watchlist-store'

export type RadarKind = 'trending' | 'new'
export type RadarLevel = 'ok' | 'warn' | 'danger'

export type RadarItem = {
  address: string
  symbol: string | null
  name: string | null
  image: string | null
  poolAddress: string | null
  poolName: string | null
  dex: string | null
  priceUsd: number | null
  liquidityUsd: number | null
  volume24: number | null
  priceChange24: number | null
  ageHours: number | null
  buys24: number | null
  sells24: number | null
  quickScore: number
  quickLevel: RadarLevel
  reasons: string[]
}

export type RadarResponse = { kind: RadarKind; fetchedAt: string; items: RadarItem[] }

const LEVEL_LABEL: Record<RadarLevel, string> = { danger: 'High risk', ok: 'Looks OK', warn: 'Be careful' }
const REFRESH_MS = 90_000

export async function fetchRadar(kind: RadarKind): Promise<RadarResponse> {
  const r = await fetch(`${SCOUT_API}/api/radar?kind=${kind}`)
  const body = await r.json().catch(() => null)
  if (!r.ok || !body || body.error) {
    if (r.status === 404 && !body) throw new Error('Radar is not available on the server yet.')
    throw new Error(body?.error ?? `Server error ${r.status}`)
  }
  const items = Array.isArray(body.items) ? (body.items as RadarItem[]) : []
  return { fetchedAt: String(body.fetchedAt ?? new Date().toISOString()), items, kind }
}

function useAppActive() {
  const [active, setActive] = useState(AppState.currentState === 'active')
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setActive(s === 'active'))
    return () => sub.remove()
  }, [])
  return active
}

export function formatAge(hours: number | null | undefined): string | null {
  if (hours === null || hours === undefined || !Number.isFinite(hours) || hours < 0) return null
  if (hours < 1) return '<1h'
  if (hours < 48) return `${Math.round(hours)}h`
  if (hours < 24 * 60) return `${Math.round(hours / 24)}d`
  if (hours < 24 * 365 * 2) return `${Math.round(hours / 24 / 30)}mo`
  return `${Math.round(hours / 24 / 365)}y`
}

function normLevel(l: unknown): RadarLevel {
  return l === 'ok' || l === 'warn' || l === 'danger' ? l : 'warn'
}

export function ScoutFeatureRadar() {
  const router = useRouter()
  const { tintColor } = useTheme()
  const focused = useIsFocused()
  const appActive = useAppActive()
  const [kind, setKind] = useState<RadarKind>('trending')
  const [manualRefresh, setManualRefresh] = useState(false)
  const money = useMoney()
  const watched = useStore(watchlist)
  const watchedSet = new Set(watched.map((w) => w.address))

  const query = useQuery({
    queryFn: () => fetchRadar(kind),
    queryKey: ['scout-radar', kind],
    refetchInterval: focused && appActive ? REFRESH_MS : false,
    refetchIntervalInBackground: false,
    retry: 1,
    staleTime: 30_000,
  })

  async function onRefresh() {
    setManualRefresh(true)
    try {
      await query.refetch()
    } finally {
      setManualRefresh(false)
    }
  }

  function open(address: string) {
    router.push({ params: { address }, pathname: '/token' })
  }

  const header = (
    <View className="gap-3 pb-3 pt-2">
      <Text className="text-base leading-6 text-neutral-600 dark:text-neutral-400">
        Live Solana pools from CoinGecko, pre-scored for rug-pull risk. Tap for the full report.
      </Text>
      <View className="flex-row rounded-xl border border-neutral-300 p-1 dark:border-neutral-700">
        {(
          [
            ['trending', 'Trending'],
            ['new', 'New pools'],
          ] as const
        ).map(([k, title]) => {
          const active = k === kind
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              className="flex-1 items-center rounded-lg py-2"
              key={k}
              onPress={() => setKind(k)}
              style={{ backgroundColor: active ? tintColor : 'transparent' }}
            >
              <Text style={{ color: active ? '#fff' : '#737373', fontWeight: '600' }}>{title}</Text>
            </Pressable>
          )
        })}
      </View>
      {query.data && query.data.items.length ? (
        <Text className="text-xs text-neutral-500">
          {query.data.items.length} pools · updated {timeAgo(Date.parse(query.data.fetchedAt))} · refreshes every 90 s
        </Text>
      ) : null}
    </View>
  )

  const footer = (
    <Pressable accessibilityRole="link" onPress={() => void Linking.openURL('https://www.coingecko.com/en/api')}>
      <Text className="py-4 text-center text-xs text-neutral-500">
        Data: <Text className="font-semibold text-[#8DC63F]">CoinGecko</Text> onchain API
      </Text>
    </Pressable>
  )

  let empty: React.ReactElement
  if (query.isLoading) {
    empty = <RadarSkeleton />
  } else if (query.isError) {
    empty = (
      <Card className="w-full items-center gap-3 p-4">
        <Ionicons color={LEVEL_COLOR.danger} name="cloud-offline-outline" size={32} />
        <Text className="text-center text-base font-semibold text-neutral-900 dark:text-white">
          Could not load the radar
        </Text>
        <Text className="text-center text-sm text-neutral-500">
          {query.error instanceof Error ? query.error.message : 'Network error.'}
        </Text>
        <Button onPress={() => void query.refetch()} variant="outline">
          Try again
        </Button>
      </Card>
    )
  } else {
    empty = (
      <Card className="w-full items-center gap-2 p-4">
        <Ionicons color="#737373" name="radio-outline" size={32} />
        <Text className="text-center text-sm text-neutral-500">No pools right now. Pull down to refresh.</Text>
      </Card>
    )
  }

  return (
    <FlatList
      className="flex-1 bg-white dark:bg-black"
      contentContainerClassName="gap-3 px-4 py-2"
      contentInsetAdjustmentBehavior="automatic"
      data={query.isError && !query.data ? [] : (query.data?.items ?? [])}
      keyExtractor={(item, i) => `${item.address}-${item.poolAddress ?? i}`}
      ListEmptyComponent={empty}
      ListFooterComponent={footer}
      ListHeaderComponent={header}
      refreshControl={
        <RefreshControl onRefresh={() => void onRefresh()} refreshing={manualRefresh} tintColor={tintColor} />
      }
      renderItem={({ item }) => (
        <RadarRow
          formatMoney={money.format}
          item={item}
          onOpen={() => open(item.address)}
          watched={watchedSet.has(item.address)}
        />
      )}
    />
  )
}

function RadarRow({
  formatMoney,
  item,
  onOpen,
  watched,
}: {
  formatMoney: (n: number | null | undefined) => string
  item: RadarItem
  onOpen: () => void
  watched: boolean
}) {
  const level = normLevel(item.quickLevel)
  const color = LEVEL_COLOR[level]
  const age = formatAge(item.ageHours)
  const ch = item.priceChange24
  const chColor = ch === null || ch === undefined ? '#737373' : ch >= 0 ? LEVEL_COLOR.ok : LEVEL_COLOR.danger
  const reasons = (item.reasons ?? []).slice(0, 2)

  return (
    <Pressable accessibilityRole="button" onPress={onOpen}>
      <Card className="gap-2 p-3">
        <View className="flex-row items-center gap-3">
          {item.image ? (
            <Image className="h-10 w-10 rounded-full bg-neutral-200 dark:bg-neutral-800" source={{ uri: item.image }} />
          ) : (
            <View className="h-10 w-10 items-center justify-center rounded-full bg-neutral-200 dark:bg-neutral-800">
              <Text className="font-bold text-neutral-500">{(item.symbol ?? '?').slice(0, 1).toUpperCase()}</Text>
            </View>
          )}
          <View className="flex-1">
            <Text className="text-base font-semibold text-neutral-900 dark:text-white" numberOfLines={1}>
              {item.symbol ?? 'Unknown'}
              {item.name ? <Text className="text-sm font-normal text-neutral-500"> {item.name}</Text> : null}
            </Text>
            <Text className="text-xs text-neutral-500" numberOfLines={1}>
              Liq {formatMoney(item.liquidityUsd)}
              {age ? ` · ${age}` : ''}
              {ch !== null && ch !== undefined ? (
                <Text style={{ color: chColor }}>
                  {' · '}
                  {ch >= 0 ? '+' : ''}
                  {ch.toFixed(Math.abs(ch) >= 100 ? 0 : 1)}%
                </Text>
              ) : null}
            </Text>
          </View>
          <View
            accessibilityLabel={`Risk score ${item.quickScore}, ${LEVEL_LABEL[level]}`}
            className="min-w-12 items-center rounded-full px-2 py-1"
            style={{ backgroundColor: `${color}22`, borderColor: color, borderWidth: 1.5 }}
          >
            <Text className="font-bold" style={{ color }}>
              {Math.round(item.quickScore)}
            </Text>
          </View>
          <Pressable
            accessibilityLabel={watched ? 'Remove from watchlist' : 'Add to watchlist'}
            accessibilityRole="button"
            hitSlop={10}
            onPress={() =>
              toggleWatch({
                address: item.address,
                image: item.image,
                label: LEVEL_LABEL[level],
                name: item.name,
                quick: true,
                score: Math.round(item.quickScore),
                symbol: item.symbol,
              })
            }
          >
            <Ionicons color={watched ? '#F59E0B' : '#A3A3A3'} name={watched ? 'star' : 'star-outline'} size={22} />
          </Pressable>
        </View>
        {reasons.length ? (
          <View className="flex-row flex-wrap gap-1.5">
            {reasons.map((r) => {
              const c = level === 'danger' ? LEVEL_COLOR.danger : LEVEL_COLOR.warn
              return (
                <View className="rounded-full px-2 py-0.5" key={r} style={{ backgroundColor: `${c}1F` }}>
                  <Text className="text-xs" numberOfLines={1} style={{ color: c }}>
                    {r}
                  </Text>
                </View>
              )
            })}
          </View>
        ) : null}
      </Card>
    </Pressable>
  )
}

function RadarSkeleton() {
  return (
    <View className="gap-3">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <Card className="flex-row items-center gap-3 p-3" key={i}>
          <View className="h-10 w-10 rounded-full bg-neutral-200 dark:bg-neutral-800" />
          <View className="flex-1 gap-2">
            <View className="h-3.5 w-1/3 rounded bg-neutral-200 dark:bg-neutral-800" />
            <View className="h-3 w-2/3 rounded bg-neutral-200 dark:bg-neutral-800" />
          </View>
          <View className="h-7 w-12 rounded-full bg-neutral-200 dark:bg-neutral-800" />
        </Card>
      ))}
    </View>
  )
}

export function timeAgo(ts: number | null | undefined, now: number = Date.now()): string {
  if (!ts || !Number.isFinite(ts)) return 'never'
  const s = Math.max(0, Math.round((now - ts) / 1000))
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h} h ago`
  return `${Math.round(h / 24)} d ago`
}
