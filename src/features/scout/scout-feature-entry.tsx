import Ionicons from '@expo/vector-icons/Ionicons'
import { useStore } from '@nanostores/react'
import { useRouter } from 'expo-router'
import { Button } from 'heroui-native/button'
import { Card } from 'heroui-native/card'
import { Input } from 'heroui-native/input'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { useTheme } from '@/features/shell/data-access/use-theme'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'

import { extractAddress } from './api'
import { CURRENCIES, currencyStore, useMoney } from './currency'
import { ScoutFeatureClipboard } from './scout-feature-clipboard'
import { ScoutFeatureQr } from './scout-feature-qr'
import { ScoutFeatureWalletCheck } from './scout-feature-wallet-check'
import { ScoutFeatureWatchlist } from './scout-feature-watchlist'
import { LEVEL_COLOR, ScoutUiAttribution } from './scout-ui'
import { navigateOnce, recentScans } from './scout-store'

const EXAMPLES = [
  { address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', name: 'BONK' },
  { address: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', name: 'JUP' },
]

// A live High risk example whose risk is real and lasting, confirmed independently (12.12.2026):
// - onchain (getAccountInfo jsonParsed): mintAuthority AND freezeAuthority both active (C9ZoVqU4…);
// - RugCheck score_normalised 78: mint + freeze still enabled, top-10 / single-holder ownership, low liquidity;
// - GoPlus: mintable 1, freezable 1; Raydium pool since 05.07.2024 (dead, so it will not change).
// A Binance-themed copycat: "creator can print more tokens" + "your tokens can be frozen". Our score: 0/100.
// Backup: BinanceCat CWcwDG1r2aMhX5sC89LX1eR7Vgc343pPyNwwUz6F9xMU (active mint, RugCheck 73, pool since 05.2024).
const RISKY_EXAMPLE = { address: 'GYJzShvnb2NkkU7uG7GAK15YHAkHj9ddYqwvpE6XcjXU', name: 'BinanceWIF' }

export function ScoutFeatureEntry() {
  const router = useRouter()
  const { tintColor } = useTheme()
  const recent = useStore(recentScans)
  const currency = useStore(currencyStore)
  const money = useMoney()
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)

  function open(address: string) {
    setError(null)
    navigateOnce(() => router.push({ params: { address }, pathname: '/report' }))
  }

  function submit() {
    if (!text.trim()) {
      setError('Paste or type a Solana token address first.')
      return
    }
    const address = extractAddress(text)
    if (!address) {
      setError('That does not look like a Solana token address.')
      return
    }
    open(address)
  }

  return (
    <ShellUiPage>
      <View className="gap-2 pt-2">
        <Text className="text-3xl font-bold text-neutral-900 dark:text-white">Is this token safe?</Text>
        <Text className="text-base leading-6 text-neutral-600 dark:text-neutral-400">
          Paste or scan a Solana token address, or a link that contains one. Token Scout checks the red flags that drain
          wallets — printable supply, freezable tokens, whale concentration, thin liquidity, brand-new pools — and
          explains them in plain English.
        </Text>
      </View>

      <ScoutFeatureClipboard onOpen={open} />

      <Card className="w-full p-4">
        <Card.Body className="gap-3">
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(v) => {
              setText(v)
              setError(null)
            }}
            onSubmitEditing={submit}
            placeholder="Token address or link"
            returnKeyType="search"
            value={text}
          />
          {error ? <Text className="text-sm text-red-600">{error}</Text> : null}
          <Button onPress={submit}>Check token</Button>
          <ScoutFeatureQr onAddress={open} />
        </Card.Body>
      </Card>

      <View className="gap-2">
        <Text className="text-sm font-semibold uppercase text-neutral-500">Try an example</Text>
        <View className="flex-row flex-wrap gap-2">
          {EXAMPLES.map((e) => (
            <Pressable
              accessibilityRole="button"
              className="rounded-full border border-neutral-300 px-4 py-2 dark:border-neutral-700"
              key={e.address}
              onPress={() => open(e.address)}
            >
              <Text className="font-semibold" style={{ color: tintColor }}>
                {e.name}
              </Text>
            </Pressable>
          ))}
          <Pressable
            accessibilityHint="Opens the report of a token with serious red flags"
            accessibilityRole="button"
            className="flex-row items-center gap-1 rounded-full border px-4 py-2"
            onPress={() => open(RISKY_EXAMPLE.address)}
            style={{ backgroundColor: `${LEVEL_COLOR.danger}14`, borderColor: LEVEL_COLOR.danger }}
          >
            <Ionicons color={LEVEL_COLOR.danger} name="warning" size={14} />
            <Text className="font-semibold" style={{ color: LEVEL_COLOR.danger }}>
              {`Try a risky one: ${RISKY_EXAMPLE.name}`}
            </Text>
          </Pressable>
        </View>
      </View>

      <ScoutFeatureWalletCheck />

      <View className="gap-2">
        <Text className="text-sm font-semibold uppercase text-neutral-500">Show values in</Text>
        <View className="flex-row flex-wrap gap-2">
          {CURRENCIES.map((c) => (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: c === currency }}
              className="rounded-full border px-3 py-1"
              key={c}
              onPress={() => currencyStore.set(c)}
              style={{
                backgroundColor: c === currency ? tintColor : 'transparent',
                borderColor: c === currency ? tintColor : '#D4D4D4',
              }}
            >
              <Text style={{ color: c === currency ? '#fff' : '#737373', fontWeight: '600' }}>{c.toUpperCase()}</Text>
            </Pressable>
          ))}
        </View>
        {money.currency !== currency ? (
          <Text className="text-xs text-neutral-500">
            Exchange rates are not available right now, so values are shown in USD.
          </Text>
        ) : null}
      </View>

      <ScoutFeatureWatchlist onOpen={open} />

      {recent.length ? (
        <View className="gap-2">
          <Text className="text-sm font-semibold uppercase text-neutral-500">Recent checks</Text>
          {recent.map((r) => (
            <Pressable accessibilityRole="button" key={r.address} onPress={() => open(r.address)}>
              <Card className="flex-row items-center gap-3 p-3">
                <Ionicons
                  color={LEVEL_COLOR[r.label === 'High risk' ? 'danger' : r.label === 'Be careful' ? 'warn' : 'ok']}
                  name="shield-checkmark"
                  size={22}
                />
                <View className="flex-1">
                  <Text className="font-semibold text-neutral-900 dark:text-white">{r.symbol ?? 'Unknown'}</Text>
                  <Text className="text-xs text-neutral-500" numberOfLines={1}>
                    {r.address}
                  </Text>
                </View>
                <Text className="font-bold text-neutral-700 dark:text-neutral-300">{r.score}/100</Text>
              </Card>
            </Pressable>
          ))}
        </View>
      ) : null}

      <ScoutUiAttribution />
    </ShellUiPage>
  )
}
