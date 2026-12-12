import Ionicons from '@expo/vector-icons/Ionicons'
import { useRouter } from 'expo-router'
import { Button } from 'heroui-native/button'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useState } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'

import { useGetPrimarySkrDomain } from '@/features/wallet/data-access/use-get-primary-skr-domain'
import { useHasSeekerGenesisToken } from '@/features/wallet/data-access/use-has-seeker-genesis-token'
import { WalletUiConnectButton } from '@/features/wallet/ui/wallet-ui-connect-button'
import { ellipsify } from '@/features/wallet/util/ellipsify'

import { friendlyError } from './api'
import { useMoney } from './currency'
import { LEVEL_COLOR, ScoutUiSection } from './scout-ui'
import { navigateOnce } from './scout-store'
import { useWalletCheck } from './wallet-check'

// One tap: check every token in the connected wallet and show the dangerous ones first.
export function ScoutFeatureWalletCheck() {
  const wallet = useMobileWallet()
  const [run, setRun] = useState(false)
  const owner = wallet.account?.address
  const check = useWalletCheck(owner, run)
  const money = useMoney()
  const router = useRouter()

  return (
    <ScoutUiSection title="Check my whole wallet">
      {!owner ? (
        <>
          <Text className="pb-3 text-sm leading-5 text-neutral-600 dark:text-neutral-400">
            Connect your wallet and Token Scout checks every token you hold, riskiest first. Read-only: nothing is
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
          ) : !check.data?.length ? (
            <Text className="py-2 text-neutral-500">No tokens with a balance in this wallet on mainnet.</Text>
          ) : (
            <View className="gap-1">
              <Text className="pb-1 text-sm text-neutral-500">
                {check.data.filter((h) => h.verdict?.level === 'danger').length} high-risk of {check.data.length} tokens
              </Text>
              {check.data.map((h) => (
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
                    <Text className="font-semibold text-neutral-900 dark:text-white">
                      {h.report?.token.symbol ?? ellipsify(h.mint, 4)}
                    </Text>
                    <Text className="text-xs text-neutral-500">
                      {h.verdict ? `${h.verdict.label} · ${h.verdict.score}/100` : (h.error ?? 'No data')}
                    </Text>
                  </View>
                  <Text className="font-semibold text-neutral-800 dark:text-neutral-200">
                    {money.format(h.valueUsd)}
                  </Text>
                  {h.report ? <Ionicons color="#9CA3AF" name="chevron-forward" size={16} /> : null}
                </Pressable>
              ))}
            </View>
          )}
        </>
      )}
    </ScoutUiSection>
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
