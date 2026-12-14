import Ionicons from '@expo/vector-icons/Ionicons'
import { useRouter } from 'expo-router'
import { Button } from 'heroui-native/button'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { type Address, isAddress } from '@solana/kit'
import { Input } from 'heroui-native/input'
import { useState } from 'react'
import { ActivityIndicator, Pressable, Share, Text, View } from 'react-native'

import { useGetPrimarySkrDomain } from '@/features/wallet/data-access/use-get-primary-skr-domain'
import { mainnetRpc } from '@/features/wallet/data-access/mainnet-rpc'
import { useHasSeekerGenesisToken } from '@/features/wallet/data-access/use-has-seeker-genesis-token'
import { WalletUiConnectButton } from '@/features/wallet/ui/wallet-ui-connect-button'
import { ellipsify } from '@/features/wallet/util/ellipsify'

import { friendlyError } from './api'
import { useMoney } from './currency'
import { isFake, LEVEL_COLOR, ScoutUiAttribution, ScoutUiFakeTag, ScoutUiSection, verdictReason } from './scout-ui'
import { snapshotOf } from './insider-exit'
import { navigateOnce } from './scout-store'
import { watchMany } from './watchlist-store'
import { type CheckedHolding, useWalletCheck } from './wallet-check'

// One tap: check every token in the connected wallet and show the dangerous ones first.
export function ScoutFeatureWalletCheck() {
  const wallet = useMobileWallet()
  const [run, setRun] = useState(false)
  const [other, setOther] = useState<Address | null>(null)
  const [otherText, setOtherText] = useState('')
  const [otherError, setOtherError] = useState<string | null>(null)
  const mine = wallet.account?.address
  const owner = other ?? mine
  const check = useWalletCheck(owner, run)

  async function checkOther() {
    const v = otherText.trim()
    if (!isAddress(v)) {
      setOtherError('That does not look like a Solana wallet address.')
      return
    }
    setOtherError(null)
    // A token address is not a wallet: its "holdings" are spam airdrops sent to the mint itself.
    const kind = await accountKind(v)
    if (kind === 'mint') {
      setOtherError('That is a token address, not a wallet. Paste it in the token field at the top of Scout.')
      return
    }
    setOther(v)
    setRun(true)
  }
  const money = useMoney()
  const router = useRouter()

  return (
    <ScoutUiSection title="Check my whole wallet">
      {!owner ? (
        <>
          <Text className="pb-3 text-sm leading-5 text-neutral-600 dark:text-neutral-400">
            Connect your wallet, and Token Scout will check every token you hold, riskiest first. Read-only: nothing is
            signed or sent.
          </Text>
          <WalletUiConnectButton connect={wallet.connect}>Connect wallet</WalletUiConnectButton>
        </>
      ) : (
        <>
          <SeekerBadge owner={owner} />
          {!run ? (
            <Button onPress={() => setRun(true)}>Scan my tokens</Button>
          ) : check.isLoading ? (
            <View className="flex-row items-center gap-3 py-2">
              <ActivityIndicator />
              <Text className="text-neutral-500">Reading your token accounts and CoinGecko data…</Text>
            </View>
          ) : check.isError ? (
            <View className="gap-2">
              <Text className="text-red-600">{friendlyError(check.error)}</Text>
              <Button onPress={() => void check.refetch()} variant="outline">
                Try again
              </Button>
            </View>
          ) : !check.data?.items.length ? (
            <Text className="py-2 text-neutral-500">No tokens with a balance in this wallet on mainnet.</Text>
          ) : (
            <View className="gap-1">
              <RiskSummary
                data={check.data.items}
                format={money.format}
                owner={owner}
                self={!other}
                total={check.data.total}
              />
              {check.data.items.map((h) => (
                <Pressable
                  accessibilityRole="button"
                  className="flex-row items-center gap-3 py-2"
                  disabled={!h.report}
                  key={h.mint}
                  onPress={() => navigateOnce(() => router.push({ params: { address: h.mint }, pathname: '/report' }))}
                >
                  <View
                    className="h-3 w-3 rounded-full"
                    style={{ backgroundColor: LEVEL_COLOR[h.verdict?.level ?? 'unknown'] }}
                  />
                  <View className="flex-1">
                    <View className="flex-row gap-1.5">
                      <Text className="font-semibold text-neutral-900 dark:text-white">
                        {h.report?.token.symbol ?? ellipsify(h.mint, 4)}
                      </Text>
                      {isFake(h.verdict) ? <ScoutUiFakeTag /> : null}
                    </View>
                    <Text className="text-xs text-neutral-500">
                      {h.verdict
                        ? `${h.verdict.label} · ${h.verdict.score}/100${verdictReason(h.verdict)}`
                        : (h.error ?? 'No data')}
                    </Text>
                  </View>
                  {h.valueUsd === null || h.valueUsd === undefined ? (
                    <Text className="text-xs text-neutral-400">no price</Text>
                  ) : (
                    <Text className="font-semibold text-neutral-800 dark:text-neutral-200">
                      {money.format(h.valueUsd)}
                    </Text>
                  )}
                  {h.report ? <Ionicons color="#9CA3AF" name="chevron-forward" size={16} /> : null}
                </Pressable>
              ))}
            </View>
          )}
        </>
      )}
      {check.data?.items.length ? <ScoutUiAttribution /> : null}
      <View className="gap-2 pt-4">
        <Text className="text-sm text-neutral-600 dark:text-neutral-400">
          {other ? `Checking ${ellipsify(other, 4)}. ` : ''}Or check any wallet by its address — before you copy its
          trades or take a tip from it. Read-only.
        </Text>
        <Input
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={(v) => {
            setOtherText(v)
            setOtherError(null)
          }}
          onSubmitEditing={checkOther}
          placeholder="Any wallet address"
          returnKeyType="search"
          value={otherText}
        />
        {otherError ? <Text className="text-sm text-red-600">{otherError}</Text> : null}
        <View className="flex-row gap-2">
          <Button className="flex-1" isDisabled={!otherText.trim()} onPress={checkOther} variant="outline">
            Check this wallet
          </Button>
          {other && mine ? (
            <Button
              onPress={() => {
                setOther(null)
                setOtherText('')
              }}
              variant="ghost"
            >
              My wallet
            </Button>
          ) : null}
        </View>
      </View>
    </ScoutUiSection>
  )
}

// The headline judges and users remember: how much money sits in high-risk tokens.
function RiskSummary({
  data,
  format,
  owner,
  self,
  total: held,
}: {
  data: CheckedHolding[]
  format: (usd: number | null | undefined) => string
  owner: string
  self: boolean
  total: number
}) {
  const danger = data.filter((h) => h.verdict?.level === 'danger')
  const atRisk = danger.reduce((sum, h) => sum + (h.valueUsd ?? 0), 0)
  const total = data.reduce((sum, h) => sum + (h.valueUsd ?? 0), 0)
  const bad = danger.length > 0
  const color = bad ? LEVEL_COLOR.danger : LEVEL_COLOR.ok
  const whose = self ? 'my wallet' : `wallet ${ellipsify(owner, 4)}`
  const [guarded, setGuarded] = useState<number | null>(null)
  // Insider Exit Alarm for the whole bag: star every checked token with today's holder snapshot.
  function guardAll() {
    const added = watchMany(
      data
        .filter((h) => h.report && h.verdict)
        .map((h) => ({
          address: h.mint,
          image: h.report?.token.image ?? null,
          insiders: h.report && !h.report.degraded ? snapshotOf(h.report) : undefined,
          label: h.verdict?.label,
          name: h.report?.token.name ?? null,
          score: h.verdict?.score,
          symbol: h.report?.token.symbol ?? null,
        })),
    )
    setGuarded(added)
  }
  const message = bad
    ? `Token Scout checked ${whose}: ${danger.length} of ${data.length} ${data.length === 1 ? 'token is' : 'tokens are'} high-risk — ${format(atRisk)} at risk (${danger
        .slice(0, 3)
        .map((h) =>
          h.report?.token.symbol ? `$${h.report.token.symbol} (${ellipsify(h.mint, 4)})` : ellipsify(h.mint, 4),
        )
        .join(', ')}). Check yours before you ape. Data: CoinGecko API.`
    : `Token Scout checked ${whose}: no high-risk tokens among ${data.length} ${data.length === 1 ? 'token' : 'tokens'}. Check yours before you ape. Data: CoinGecko API.`
  return (
    <View className="mb-2 gap-1 rounded-2xl border p-4" style={{ backgroundColor: `${color}14`, borderColor: color }}>
      <View className="flex-row items-center gap-2">
        <Ionicons color={color} name={bad ? 'warning' : 'shield-checkmark'} size={22} />
        <Text className="text-sm font-semibold uppercase" style={{ color }}>
          {bad ? 'Money at risk' : 'No high-risk tokens'}
        </Text>
      </View>
      {bad ? (
        <Text accessibilityRole="header" className="text-4xl font-extrabold" style={{ color }}>
          {format(atRisk)}
        </Text>
      ) : null}
      <Text className="text-sm text-neutral-700 dark:text-neutral-300">
        {bad
          ? `in ${danger.length} high-risk ${danger.length === 1 ? 'token' : 'tokens'} (of ${data.length}) · ${format(total)} checked`
          : `${data.length} ${data.length === 1 ? 'token' : 'tokens'} · ${format(total)} checked`}
      </Text>
      {held > data.length ? (
        <Text className="text-xs text-neutral-500">{`Checked the first ${data.length} of ${held} tokens in this wallet.`}</Text>
      ) : null}
      <Pressable
        accessibilityRole="button"
        className="mt-2 flex-row items-center gap-1 self-start"
        onPress={() => Share.share({ message, title: 'Token Scout wallet check' }).catch(() => {})}
      >
        <Ionicons color={color} name="share-social-outline" size={16} />
        <Text className="font-semibold" style={{ color }}>
          Share the result
        </Text>
      </Pressable>
      {data.some((h) => h.report) ? (
        <Pressable
          accessibilityRole="button"
          className="mt-1 flex-row items-center gap-1 self-start"
          onPress={guardAll}
        >
          <Ionicons color={color} name="shield-outline" size={16} />
          <Text className="font-semibold" style={{ color }}>
            {guarded === null
              ? `Guard ${self ? 'my' : 'these'} tokens: alert me if insiders sell`
              : guarded > 0
                ? `Guarding ${guarded} more ${guarded === 1 ? 'token' : 'tokens'} · see Watchlist`
                : 'All these tokens are already guarded'}
          </Text>
        </Pressable>
      ) : null}
    </View>
  )
}

// Seeker bonus: show the owner's .skr name and Genesis Token status.
function SeekerBadge({ owner }: { owner: NonNullable<ReturnType<typeof useMobileWallet>['account']>['address'] }) {
  const skr = useGetPrimarySkrDomain(owner)
  const genesis = useHasSeekerGenesisToken(owner)
  const name = typeof skr.data === 'string' ? skr.data : (skr.data as { domain?: string } | null | undefined)?.domain
  return (
    <View className="flex-row items-center gap-2 pb-3">
      <Ionicons color="#14F195" name={genesis.data ? 'phone-portrait' : 'wallet-outline'} size={18} />
      <Text className="text-sm text-neutral-700 dark:text-neutral-300">
        {name ? `${name} · ` : ''}
        {ellipsify(owner, 4)}
        {genesis.data ? ' · Seeker Genesis holder' : ''}
      </Text>
    </View>
  )
}

// 'mint' = a token address (not a wallet). 'unknown' = the RPC did not answer: let the wallet check try anyway.
async function accountKind(address: Address): Promise<'mint' | 'other' | 'unknown'> {
  try {
    const r = await mainnetRpc.getAccountInfo(address, { encoding: 'jsonParsed' }).send()
    const data = r.value?.data as unknown as { parsed?: { type?: string } } | undefined
    return data && !Array.isArray(data) && data.parsed?.type === 'mint' ? 'mint' : 'other'
  } catch {
    return 'unknown'
  }
}
