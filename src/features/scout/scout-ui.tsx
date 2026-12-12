import Ionicons from '@expo/vector-icons/Ionicons'
import { Card } from 'heroui-native/card'
import { useState } from 'react'
import { Image, Linking, Pressable, Text, View } from 'react-native'
import { useUniwind } from 'uniwind'

import {
  isPersonHolder,
  PENALTY,
  SCORE_CAP,
  shortAddress,
  THRESHOLD_CAREFUL,
  THRESHOLD_OK,
  type Check,
  type Level,
  type TopHolder,
  type Verdict,
} from './risk'

// Official CoinGecko combination mark from the Brand Kit (brand.coingecko.com/resources/brand-kit), unmodified.
const CG_LOGO_LIGHT = require('../../../assets/images/coingecko-logo-light.png') // dark wordmark, for light backgrounds
const CG_LOGO_DARK = require('../../../assets/images/coingecko-logo-dark.png') // white wordmark, for dark backgrounds
const CG_LOGO_RATIO = 2000 / 438

export const LEVEL_COLOR: Record<Level, string> = {
  danger: '#DC2626',
  ok: '#16A34A',
  unknown: '#6B7280',
  warn: '#D97706',
}

const LEVEL_ICON: Record<Level, 'alert-circle' | 'checkmark-circle' | 'help-circle' | 'warning'> = {
  danger: 'alert-circle',
  ok: 'checkmark-circle',
  unknown: 'help-circle',
  warn: 'warning',
}

export function ScoutUiScoreBadge({ label, level, score }: { label: string; level: Level; score: number }) {
  const color = LEVEL_COLOR[level]
  return (
    <View className="items-center gap-1">
      <View
        className="h-28 w-28 items-center justify-center rounded-full"
        style={{ borderColor: color, borderWidth: 6 }}
      >
        <Text className="text-4xl font-bold" style={{ color }}>
          {score}
        </Text>
        <Text className="text-xs text-neutral-500">/ 100</Text>
      </View>
      <Text className="text-2xl font-bold" style={{ color }}>
        {label}
      </Text>
    </View>
  )
}

export function ScoutUiCheckRow({ check }: { check: Check }) {
  const color = LEVEL_COLOR[check.level]
  return (
    <View className="flex-row gap-3 py-2">
      <Ionicons color={color} name={LEVEL_ICON[check.level]} size={22} style={{ marginTop: 1 }} />
      <View className="flex-1 gap-0.5">
        {check.critical ? (
          <View className="self-start rounded px-1.5 py-0.5" style={{ backgroundColor: LEVEL_COLOR.danger }}>
            <Text className="text-xs font-bold text-white">CRITICAL</Text>
          </View>
        ) : null}
        <Text className="text-base font-semibold text-neutral-900 dark:text-white">{check.title}</Text>
        <Text className="text-sm leading-5 text-neutral-600 dark:text-neutral-400">{check.detail}</Text>
      </View>
      <Text
        accessibilityLabel={check.penalty ? `minus ${check.penalty} points` : 'no penalty'}
        className="w-10 pt-0.5 text-right text-sm font-semibold"
        style={{ color: check.penalty ? color : '#9CA3AF' }}
      >
        {check.penalty ? `−${check.penalty}` : '0'}
      </Text>
    </View>
  )
}

// Collapsible "Why this score": 100 − penalties = score, label thresholds, and the critical cap.
export function ScoutUiScoreExplain({ verdict }: { verdict: Verdict }) {
  const [open, setOpen] = useState(false)
  const penalized = verdict.checks.filter((c) => c.penalty > 0)
  const sum = penalized.reduce((s, c) => s + c.penalty, 0)
  const formula = penalized.length
    ? `100 − ${penalized.map((c) => c.penalty).join(' − ')} = ${verdict.rawScore}${100 - sum < 0 ? ' (floor 0)' : ''}`
    : `100 − 0 = ${verdict.rawScore}`
  return (
    <Card className="w-full p-4">
      <Card.Body className="gap-1">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          className="flex-row items-center justify-between"
          onPress={() => setOpen((v) => !v)}
        >
          <Card.Title className="text-lg font-bold">Why this score</Card.Title>
          <Ionicons color="#9CA3AF" name={open ? 'chevron-up' : 'chevron-down'} size={20} />
        </Pressable>
        {open ? (
          <View className="gap-2 pt-1">
            <Text className="font-mono text-sm text-neutral-800 dark:text-neutral-200">{formula}</Text>
            {verdict.established ? (
              <Text className="text-sm leading-5" style={{ color: LEVEL_COLOR.ok }}>
                Established token (verified on Jupiter, 90+ days, $1M+ liquidity): holder and authority checks are
                informational
              </Text>
            ) : null}
            {verdict.capped ? (
              <Text className="text-sm font-semibold" style={{ color: LEVEL_COLOR.danger }}>
                {`Capped at ${SCORE_CAP}: critical flag`}
              </Text>
            ) : null}
            <Text className="text-sm leading-5 text-neutral-600 dark:text-neutral-400">
              {`Each check takes off points: red flag −${PENALTY.danger}, warning −${PENALTY.warn}, no data −${PENALTY.unknown}, passed 0.`}
            </Text>
            <Text className="text-sm leading-5 text-neutral-600 dark:text-neutral-400">
              {`Looks OK: ${THRESHOLD_OK}+ and no red flags. Be careful: ${THRESHOLD_CAREFUL}–${THRESHOLD_OK - 1}. High risk: below ${THRESHOLD_CAREFUL} or any red flag. Active mint, freeze or honeypot keeps the score at ${SCORE_CAP} or lower.`}
            </Text>
          </View>
        ) : null}
      </Card.Body>
    </Card>
  )
}

// Very new token with little data: the score is provisional (red flags are still shown).
export function ScoutUiProvisionalBanner() {
  return (
    <View
      className="w-full flex-row items-center gap-2 rounded-xl border p-3"
      style={{ borderColor: LEVEL_COLOR.warn }}
    >
      <Ionicons color={LEVEL_COLOR.warn} name="time-outline" size={20} />
      <Text className="flex-1 text-sm font-semibold" style={{ color: LEVEL_COLOR.warn }}>
        New token — little data yet. Score is provisional.
      </Text>
    </View>
  )
}

export function ScoutUiSection({ children, title }: { children: React.ReactNode; title: string }) {
  return (
    <Card className="w-full gap-2 p-4">
      <Card.Body className="gap-1">
        <Card.Title className="pb-1 text-lg font-bold">{title}</Card.Title>
        {children}
      </Card.Body>
    </Card>
  )
}

// CoinGecko attribution (required wherever CoinGecko data is shown), per
// https://brand.coingecko.com/resources/attribution-guide : official logo + "Powered by CoinGecko API" linking to the API page.
export function ScoutUiAttribution({ address }: { address?: string }) {
  const { theme } = useUniwind()
  const logoHeight = 20
  return (
    <View className="items-center gap-1 py-3">
      <Pressable
        accessibilityLabel="Powered by CoinGecko API"
        accessibilityRole="link"
        className="items-center gap-1"
        onPress={() => void Linking.openURL('https://www.coingecko.com/en/api/')}
      >
        <Image
          accessibilityIgnoresInvertColors
          resizeMode="contain"
          source={theme === 'dark' ? CG_LOGO_DARK : CG_LOGO_LIGHT}
          style={{ height: logoHeight, width: logoHeight * CG_LOGO_RATIO }}
        />
        <Text className="text-xs text-neutral-500">
          Powered by <Text className="font-semibold text-neutral-700 dark:text-neutral-300">CoinGecko API</Text>
        </Text>
      </Pressable>
      {address ? (
        <Text
          accessibilityRole="link"
          className="text-xs text-neutral-500 underline"
          onPress={() => void Linking.openURL(`https://www.geckoterminal.com/solana/tokens/${address}`)}
        >
          View source data on GeckoTerminal
        </Text>
      ) : null}
    </View>
  )
}

// Star toggle for the watchlist.
export function ScoutUiStarButton({ onPress, watched }: { onPress: () => void; watched: boolean }) {
  return (
    <Pressable
      accessibilityLabel={watched ? 'Remove from watchlist' : 'Add to watchlist'}
      accessibilityRole="button"
      accessibilityState={{ selected: watched }}
      className="h-11 w-11 items-center justify-center rounded-full"
      hitSlop={8}
      onPress={onPress}
    >
      <Ionicons color={watched ? '#F59E0B' : '#9CA3AF'} name={watched ? 'star' : 'star-outline'} size={28} />
    </Pressable>
  )
}

// Collapsible list of the biggest holders (top 5).
export function ScoutUiTopHolders({ holders }: { holders: TopHolder[] }) {
  const [open, setOpen] = useState(false)
  const top = holders.slice(0, 5)
  if (!top.length) return null
  return (
    <Card className="w-full p-4">
      <Card.Body className="gap-1">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          className="flex-row items-center justify-between"
          onPress={() => setOpen((v) => !v)}
        >
          <Card.Title className="text-lg font-bold">Top holders</Card.Title>
          <View className="flex-row items-center gap-1">
            {!open ? <Text className="text-sm text-neutral-500">#1 holds {top[0].pct.toFixed(1)}%</Text> : null}
            <Ionicons color="#9CA3AF" name={open ? 'chevron-up' : 'chevron-down'} size={20} />
          </View>
        </Pressable>
        {open
          ? top.map((h, i) => (
              <View className="flex-row items-center gap-2 py-1" key={`${h.address}-${i}`}>
                <Text className="w-6 text-sm text-neutral-500">{h.rank ?? i + 1}</Text>
                <View className="flex-1">
                  <Text className="font-mono text-sm text-neutral-800 dark:text-neutral-200" numberOfLines={1}>
                    {shortAddress(h.address)}
                  </Text>
                  {h.label ? (
                    <Text className="text-xs text-neutral-500" numberOfLines={1}>
                      {h.label}
                      {!isPersonHolder(h) ? ' · not a personal wallet' : ''}
                    </Text>
                  ) : null}
                </View>
                <Text className="font-semibold text-neutral-800 dark:text-neutral-200">{h.pct.toFixed(2)}%</Text>
              </View>
            ))
          : null}
      </Card.Body>
    </Card>
  )
}
