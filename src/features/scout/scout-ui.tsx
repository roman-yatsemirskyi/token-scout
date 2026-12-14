import Ionicons from '@expo/vector-icons/Ionicons'
import { Card } from 'heroui-native/card'
import { useState } from 'react'
import { Image, Linking, Pressable, Text, View } from 'react-native'
import { useUniwind } from 'uniwind'

import {
  isPersonHolder,
  linkedGroups,
  linkedLevel,
  linkedLine,
  PENALTY,
  SCORE_CAP,
  shortAddress,
  THRESHOLD_CAREFUL,
  THRESHOLD_OK,
  type Check,
  type Level,
  type LinkedHolders,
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
        {check.penalty ? `−${check.penalty}` : ''}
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
                informational.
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
              {`Looks OK: ${THRESHOLD_OK}+ and no red flags. Be careful: ${THRESHOLD_CAREFUL}–${THRESHOLD_OK - 1}. High risk: below ${THRESHOLD_CAREFUL} or any red flag. An active mint or freeze authority, a honeypot flag, or a fake ticker keeps the score at ${SCORE_CAP} or lower.`}
            </Text>
          </View>
        ) : null}
      </Card.Body>
    </Card>
  )
}

// A token that copies the ticker of a top coin: shown as FAKE next to its symbol everywhere (court 13.12: the fake
// "Bonk" in a wallet and the real Bonk read as the same coin with two different scores).
// Why a list row's label differs from what its score alone would say (court 14.12, judge 6).
export function verdictReason(v: Pick<Verdict, 'label' | 'score'>): string {
  if (v.label === 'High risk' && v.score >= THRESHOLD_CAREFUL) return ' · red flag'
  if (v.label === 'Be careful' && v.score >= THRESHOLD_OK) return ' · too new'
  return ''
}

export function isFake(v: Pick<Verdict, 'checks'> | null | undefined): boolean {
  return !!v?.checks.some((c) => c.id === 'impostor' && c.level === 'danger')
}

export function ScoutUiFakeTag() {
  return (
    <View
      accessibilityLabel="Fake token: copies the ticker of a well-known coin"
      className="self-center rounded px-1.5 py-0.5"
      style={{ backgroundColor: LEVEL_COLOR.danger }}
    >
      <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '800', letterSpacing: 0.5 }}>FAKE</Text>
    </View>
  )
}

// The score scale, always visible under the score (court 13.12: "70 — High risk" in red with no visible thresholds).
export function ScoutUiScaleLegend({ verdict }: { verdict: Pick<Verdict, 'label' | 'score'> }) {
  const parts: { label: Verdict['label']; range: string; level: Level }[] = [
    { label: 'High risk', level: 'danger', range: `0–${THRESHOLD_CAREFUL - 1}` },
    { label: 'Be careful', level: 'warn', range: `${THRESHOLD_CAREFUL}–${THRESHOLD_OK - 1}` },
    { label: 'Looks OK', level: 'ok', range: `${THRESHOLD_OK}–100` },
  ]
  const byFlag = verdict.label === 'High risk' && verdict.score >= THRESHOLD_CAREFUL
  return (
    <View className="w-full items-center gap-1">
      <View className="flex-row justify-center gap-2">
        {parts.map((p) => (
          <View
            className="rounded-full px-2 py-0.5"
            key={p.label}
            style={{
              backgroundColor: p.label === verdict.label ? LEVEL_COLOR[p.level] : 'transparent',
              borderColor: LEVEL_COLOR[p.level],
              borderWidth: 1,
            }}
          >
            <Text
              style={{
                color: p.label === verdict.label ? '#FFFFFF' : LEVEL_COLOR[p.level],
                fontSize: 11,
                fontWeight: '700',
              }}
            >
              {`${p.range} ${p.label}`}
            </Text>
          </View>
        ))}
      </View>
      <Text className="text-center text-xs text-neutral-600 dark:text-neutral-400">
        {byFlag
          ? 'High risk despite the score: at least one red flag below.'
          : 'Any red flag = High risk, whatever the score. Under 3 days old: at most Be careful.'}
      </Text>
    </View>
  )
}

export function ScoutUiDisclaimer() {
  return (
    <Text className="w-full text-center text-xs leading-5 text-neutral-600 dark:text-neutral-400">
      Not financial advice. Token Scout reads public onchain data and can miss new tricks; a good score is not a
      guarantee and a share card is not an endorsement. Check the address yourself before you buy.
    </Text>
  )
}

// Shown when the report came from a fallback provider (CoinGecko unreachable at that moment).
export function ScoutUiDegradedBanner({ source }: { source?: string }) {
  return (
    <View
      className="w-full flex-row items-center gap-2 rounded-xl border p-3"
      style={{ borderColor: LEVEL_COLOR.warn }}
    >
      <Ionicons color={LEVEL_COLOR.warn} name="cloud-offline-outline" size={20} />
      <Text className="flex-1 text-sm font-semibold" style={{ color: LEVEL_COLOR.warn }}>
        {source === 'dexscreener'
          ? 'Limited check: CoinGecko is unreachable right now, so price and pools come from DexScreener and holder checks are missing.'
          : 'CoinGecko Pro is unreachable right now: this report uses the public GeckoTerminal data. Re-check in a minute.'}
      </Text>
    </View>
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
export function ScoutUiAttribution({ address, source }: { address?: string; source?: string }) {
  const { theme } = useUniwind()
  const logoHeight = 20
  return (
    <View className="items-center gap-1 py-3">
      {source === 'dexscreener' ? (
        <Text
          accessibilityRole="link"
          className="text-xs text-neutral-600 underline dark:text-neutral-400"
          onPress={() => void Linking.openURL(`https://dexscreener.com/solana/${address ?? ''}`)}
        >
          This report: price and pools from DexScreener (CoinGecko was unreachable)
        </Text>
      ) : null}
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

// Name to show next to the symbol, or null when it would repeat it ("Bonk Bonk", QA 12 bug B8).
export function secondName(symbol: string | null | undefined, name: string | null | undefined): string | null {
  const n = (name ?? '').trim()
  if (!n) return null
  return symbol && symbol.trim().toLowerCase() === n.toLowerCase() ? null : n
}

// What a holder is, in plain words. CoinGecko gives some holders a generic name like "Wallet 3", which says
// nothing (QA 12, bug B7): those are shown by address only. Exchanges, pools and burn/lock contracts get an
// explicit tag, so the user knows that a big share there is not one person.
export function holderTag(h: TopHolder): { kind: 'exchange' | 'pool' | 'burn' | 'label'; text: string } | null {
  const label = (h.label ?? '').trim()
  if (!label || /^(wallet|holder|account|address)\s*#?\d*$/i.test(label)) return null
  if (/\b(burn(ed)?|lock(ed|er)?|dead)\b/i.test(label))
    return { kind: 'burn', text: label.toLowerCase() === 'burn' ? 'Burn address' : `Burn / lock · ${label}` }
  if (/exchange|binance|bybit|okx|coinbase|kraken|gate\.io|kucoin|bitget|mexc|htx|crypto\.com/i.test(label))
    return { kind: 'exchange', text: label.toLowerCase() === 'exchange' ? 'Exchange wallet' : `Exchange · ${label}` }
  if (!isPersonHolder(h))
    return {
      kind: 'pool',
      text: /\b(LP|pool)\b/i.test(label) ? `Liquidity pool · ${label}` : `Pool / program · ${label}`,
    }
  return { kind: 'label', text: label }
}

const TAG_STYLE: Record<'exchange' | 'pool' | 'burn', { backgroundColor: string; color: string }> = {
  burn: { backgroundColor: '#E5E7EB', color: '#374151' },
  exchange: { backgroundColor: '#DBEAFE', color: '#1E40AF' },
  pool: { backgroundColor: '#DCFCE7', color: '#166534' },
}

// Collapsible list of the biggest holders (top 5, plus any linked wallet from the top 10).
export function ScoutUiTopHolders({
  holders,
  linked,
  established = false,
}: {
  holders: TopHolder[]
  linked?: LinkedHolders | null
  established?: boolean
}) {
  const [open, setOpen] = useState(false)
  const groups = linkedGroups(linked)
  const linkedSet = new Set(groups.flatMap((g) => g.wallets))
  const top = holders.slice(0, 10).filter((h, i) => i < 5 || linkedSet.has(h.address))
  if (!top.length) return null
  const lineColor = (lvl: 'danger' | 'warn' | 'ok') => (established || lvl === 'ok' ? '#6B7280' : LEVEL_COLOR[lvl])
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
        {groups.map((g) => (
          <Text className="text-sm" key={g.funder} style={{ color: lineColor(linkedLevel(g)) }}>
            {linkedLine(g, holders.length || 10)}
          </Text>
        ))}
        {open
          ? top.map((h, i) => {
              const tag = holderTag(h)
              return (
                <View className="flex-row items-center gap-2 py-1" key={`${h.address}-${i}`}>
                  <Text className="w-6 text-sm text-neutral-500">{h.rank ?? i + 1}</Text>
                  <View className="flex-1">
                    <View className="flex-row items-center gap-2">
                      <Text className="font-mono text-sm text-neutral-800 dark:text-neutral-200" numberOfLines={1}>
                        {shortAddress(h.address)}
                      </Text>
                      {linkedSet.has(h.address) ? (
                        <Text
                          accessibilityLabel="linked wallet: funded by the same wallet as other top holders"
                          className="rounded px-1 text-xs font-semibold"
                          style={{ backgroundColor: '#FEF3C7', color: '#92400E' }}
                        >
                          linked
                        </Text>
                      ) : null}
                    </View>
                    {tag ? (
                      tag.kind === 'label' ? (
                        <Text className="text-xs text-neutral-500" numberOfLines={1}>
                          {tag.text}
                        </Text>
                      ) : (
                        <Text
                          className="self-start rounded px-1 text-xs font-semibold"
                          numberOfLines={1}
                          style={TAG_STYLE[tag.kind]}
                        >
                          {tag.text}
                        </Text>
                      )
                    ) : null}
                  </View>
                  <Text className="font-semibold text-neutral-800 dark:text-neutral-200">{h.pct.toFixed(2)}%</Text>
                </View>
              )
            })
          : null}
      </Card.Body>
    </Card>
  )
}

const AVATAR_COLORS = ['#2563EB', '#7C3AED', '#DB2777', '#EA580C', '#0D9488', '#4F46E5', '#0891B2', '#65A30D']

// Token logo, or the first letters of the symbol on a colored circle when there is no logo
// (CoinGecko returns a "missing.png" placeholder for unknown tokens) or the image fails to load.
export function ScoutUiTokenAvatar({
  image,
  seed,
  size,
  symbol,
}: {
  image: string | null | undefined
  seed: string
  size: number
  symbol: string | null | undefined
}) {
  const [failed, setFailed] = useState<string | null>(null)
  const usable = !!image && !/missing/i.test(image) && failed !== image
  const box = { borderRadius: size / 2, height: size, width: size }
  if (usable) {
    return (
      <Image
        accessibilityIgnoresInvertColors
        className="bg-neutral-200 dark:bg-neutral-800"
        onError={() => setFailed(image)}
        source={{ uri: image }}
        style={box}
      />
    )
  }
  let h = 0
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  const clean = (symbol ?? '').replace(/[\s$.,:;!?()\[\]{}'"`/\\-]/g, '')
  const letters = Array.from(clean).slice(0, 2).join('').toUpperCase() || '?'
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        box,
        { alignItems: 'center', backgroundColor: AVATAR_COLORS[h % AVATAR_COLORS.length], justifyContent: 'center' },
      ]}
    >
      <Text style={{ color: '#fff', fontSize: size * (letters.length > 1 ? 0.36 : 0.44), fontWeight: '700' }}>
        {letters}
      </Text>
    </View>
  )
}
