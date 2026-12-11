import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { confirmOwner } from '@/features/scout/guard'
import { Button } from 'heroui-native/button'
import { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Image, Linking, Text, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { WalletUiConnectButton } from '@/features/wallet/ui/wallet-ui-connect-button'
import { WalletUiStatusAlert } from '@/features/wallet/ui/wallet-ui-status-alert'
import { executeWalletSignAndSendTransaction } from '@/features/wallet/util/execute-wallet-sign-and-send-transaction'
import { executeWalletSignMessage } from '@/features/wallet/util/execute-wallet-sign-message'
import { formatError } from '@/features/wallet/util/format-error'

import { useTokenReport } from './api'
import { useMoney } from './currency'
import { assess, memoFor } from './risk'
import { rememberScan } from './scout-store'
import { ScoutUiAttribution, ScoutUiCheckRow, ScoutUiScoreBadge, ScoutUiSection } from './scout-ui'

export function ScoutFeatureReport({ address }: { address: string }) {
  const query = useTokenReport(address)
  const report = query.data
  const money = useMoney()
  // Re-assess only when the data or the display currency changes (format() is a new function every render).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const verdict = useMemo(() => (report ? assess(report, new Date(), money.format) : null), [report, money.currency])

  useEffect(() => {
    if (report && verdict) {
      rememberScan({ address, at: Date.now(), label: verdict.label, score: verdict.score, symbol: report.token.symbol })
    }
  }, [address, report, verdict])

  if (query.isLoading) {
    return (
      <ShellUiPage centered>
        <ActivityIndicator size="large" />
        <Text className="text-center text-neutral-500">Reading onchain data from CoinGecko…</Text>
      </ShellUiPage>
    )
  }

  if (query.isError || !report || !verdict) {
    return (
      <ShellUiPage centered>
        <WalletUiStatusAlert
          description={query.error ? formatError(query.error) : 'No data.'}
          status="danger"
          title="Could not check this token"
        />
        <Button onPress={() => void query.refetch()} variant="outline">
          Try again
        </Button>
      </ShellUiPage>
    )
  }

  const t = report.token
  return (
    <ShellUiPage>
      <View className="flex-row items-center gap-3 pt-2">
        {t.image ? <Image className="h-12 w-12 rounded-full" source={{ uri: t.image }} /> : null}
        <View className="flex-1">
          <Text className="text-2xl font-bold text-neutral-900 dark:text-white">{t.name ?? 'Unknown token'}</Text>
          <Text className="text-sm text-neutral-500">
            {t.symbol ?? '?'} · {money.format(t.priceUsd)}
            {t.marketCapUsd ? ` · mcap ${money.format(t.marketCapUsd)}` : t.fdvUsd ? ` · FDV ${money.format(t.fdvUsd)}` : ''}
          </Text>
        </View>
      </View>

      <ScoutUiScoreBadge label={verdict.label} level={verdict.level} score={verdict.score} />
      <Text className="text-center text-base leading-6 text-neutral-700 dark:text-neutral-300">{verdict.summary}</Text>

      <ScoutUiSection title="What we checked">
        {verdict.checks.map((c) => (
          <ScoutUiCheckRow check={c} key={c.id} />
        ))}
      </ScoutUiSection>

      {report.pools.length ? (
        <ScoutUiSection title="Where it trades">
          {report.pools.slice(0, 3).map((p) => (
            <View className="flex-row justify-between py-1" key={p.address}>
              <Text className="flex-1 text-neutral-800 dark:text-neutral-200" numberOfLines={1}>
                {p.name}
                {p.dex ? ` · ${p.dex}` : ''}
              </Text>
              <Text className="font-semibold text-neutral-800 dark:text-neutral-200">{money.format(p.liquidityUsd)}</Text>
            </View>
          ))}
        </ScoutUiSection>
      ) : null}

      <ScoutFeatureRecord memo={memoFor(report, verdict)} />

      <ScoutUiAttribution address={t.address} />
    </ShellUiPage>
  )
}

// Wallet flow: connect via Mobile Wallet Adapter, sign and send a memo that records the verdict onchain.
function ScoutFeatureRecord({ memo }: { memo: string }) {
  const wallet = useMobileWallet()
  const { client, cluster } = useAppCluster()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string; signature?: string; proof?: string } | null>(null)

  async function run(kind: 'sign' | 'onchain') {
    setBusy(true)
    setResult(null)
    try {
      const guard = await confirmOwner(kind === 'onchain' ? 'record verdict onchain' : 'sign verdict')
      if (!guard.ok) {
        setResult({ ok: false, text: guard.reason })
        return
      }
      if (kind === 'onchain') {
        const signature = await executeWalletSignAndSendTransaction({
          account: wallet.account!,
          client,
          getTransactionSigner: wallet.getTransactionSigner,
          text: memo,
        })
        setResult({ ok: true, signature, text: 'Recorded onchain.' })
      } else {
        // Free: the wallet signs the verdict text (no transaction, no fee). Anyone can verify it with the address.
        const proof = await executeWalletSignMessage({ signMessages: wallet.signMessages, text: memo })
        setResult({ ok: true, proof, text: 'Verdict signed by your wallet.' })
      }
    } catch (e) {
      setResult({ ok: false, text: formatError(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <ScoutUiSection title="Keep a signed record">
      <Text className="pb-2 text-sm leading-5 text-neutral-600 dark:text-neutral-400">
        Sign this verdict with your wallet: a tamper-proof, timestamped note of what you knew before you traded. Signing
        is free; recording it onchain as a memo costs a tiny network fee.
      </Text>
      <Text className="pb-3 font-mono text-xs text-neutral-500">{memo}</Text>
      {!wallet.account ? (
        <WalletUiConnectButton connect={wallet.connect}>Connect wallet</WalletUiConnectButton>
      ) : (
        <View className="gap-2">
          <Button isDisabled={busy} onPress={() => void run('sign')}>
            {busy ? 'Waiting for wallet…' : 'Sign verdict (free)'}
          </Button>
          <Button isDisabled={busy} onPress={() => void run('onchain')} variant="outline">
            Record onchain (memo)
          </Button>
        </View>
      )}
      {result ? (
        <View className="pt-3">
          <WalletUiStatusAlert
            description={
              result.signature
                ? `Signature: ${result.signature}`
                : result.proof
                  ? `Signer: ${wallet.account?.address}\nSignature: ${result.proof.slice(0, 44)}…`
                  : result.text
            }
            status={result.ok ? 'success' : 'danger'}
            title={result.ok ? result.text : 'Not recorded'}
          />
          {result.signature ? (
            <Text
              className="pt-2 text-center text-sm font-semibold text-blue-600"
              onPress={() =>
                void Linking.openURL(
                  `https://explorer.solana.com/tx/${result.signature}${cluster.id.includes('devnet') ? '?cluster=devnet' : ''}`,
                )
              }
            >
              View on Solana Explorer
            </Text>
          ) : null}
        </View>
      ) : null}
    </ScoutUiSection>
  )
}
