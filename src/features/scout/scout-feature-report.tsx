import { useStore } from '@nanostores/react'
import { getBase58Decoder } from '@solana/kit'
import { getExplorerUrl, useMobileWallet } from '@wallet-ui/react-native-kit'
import { confirmOwner } from '@/features/scout/guard'
import { Button } from 'heroui-native/button'
import { useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Linking, Modal, Pressable, Text, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { WalletUiConnectButton } from '@/features/wallet/ui/wallet-ui-connect-button'
import { WalletUiStatusAlert } from '@/features/wallet/ui/wallet-ui-status-alert'
import { executeWalletSignAndSendTransaction } from '@/features/wallet/util/execute-wallet-sign-and-send-transaction'

import { friendlyError, isTokenAddress, useTokenReport } from './api'
import { useMoney } from './currency'
import { assess, lockPct, memoFor, type ScoutReport, type Verdict } from './risk'
import { ScoutFeatureShareVerdict } from './scout-feature-share-card'
import { useVerdictHaptics } from './scout-haptics'
import { rememberScan } from './scout-store'
import {
  isFake,
  LEVEL_COLOR,
  ScoutUiAttribution,
  ScoutUiCheckRow,
  ScoutUiDegradedBanner,
  ScoutUiDisclaimer,
  ScoutUiFakeTag,
  ScoutUiProvisionalBanner,
  ScoutUiScaleLegend,
  ScoutUiScoreBadge,
  ScoutUiScoreExplain,
  ScoutUiSection,
  ScoutUiStarButton,
  ScoutUiTokenAvatar,
  ScoutUiTopHolders,
} from './scout-ui'
import { exitsBetween, snapshotOf } from './insider-exit'
import { isWatched, toggleWatch, updateWatch, watchlist } from './watchlist-store'

export function ScoutFeatureReport({ address }: { address: string }) {
  const query = useTokenReport(address)
  const report = query.data
  const money = useMoney()
  // Re-assess only when the data or the display currency changes (format() is a new function every render).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const verdict = useMemo(() => (report ? assess(report, new Date(), money.format) : null), [report, money.currency])

  const watched = useStore(watchlist).some((w) => w.address === address)

  useEffect(() => {
    if (report && verdict) {
      rememberScan({ address, at: Date.now(), label: verdict.label, score: verdict.score, symbol: report.token.symbol })
      // Fresh result for a starred token: store it so the watchlist shows the change.
      if (isWatched(address)) updateWatch(address, verdict.score, verdict.label, isFake(verdict))
    }
  }, [address, report, verdict])

  // One vibration per opened report, matching the verdict (danger / warning / success).
  useVerdictHaptics(address, verdict?.label)

  // Opened from a deep link / share with something that is not a token address: say so (the query never runs).
  if (!isTokenAddress(address)) {
    return (
      <ShellUiPage centered>
        <WalletUiStatusAlert
          description={
            address ? `"${address.slice(0, 60)}" is not a Solana token address.` : 'No token address was given.'
          }
          status="danger"
          title="Nothing to check"
        />
      </ShellUiPage>
    )
  }

  if (query.isLoading) {
    return (
      <ShellUiPage centered>
        <ActivityIndicator size="large" />
        <Text className="text-center text-neutral-500">Reading onchain data from CoinGecko…</Text>
      </ShellUiPage>
    )
  }

  // A failed re-check keeps the last report on screen (with a note below the score) instead of hiding it.
  if (!report || !verdict) {
    return (
      <ShellUiPage centered>
        <WalletUiStatusAlert
          description={query.error ? friendlyError(query.error) : 'No data.'}
          status="danger"
          title="Could not check this token"
        />
        <Button isDisabled={query.isFetching} onPress={() => void query.refetch()} variant="outline">
          {query.isFetching ? 'Checking…' : 'Try again'}
        </Button>
      </ShellUiPage>
    )
  }

  const t = report.token
  const checkedMs = Number.isFinite(Date.parse(report.fetchedAt)) ? Date.parse(report.fetchedAt) : query.dataUpdatedAt
  const checkedAt = new Date(checkedMs)
  const hhmm = `${checkedAt.getHours() % 12 || 12}:${String(checkedAt.getMinutes()).padStart(2, '0')} ${checkedAt.getHours() < 12 ? 'AM' : 'PM'}`
  return (
    <ShellUiPage>
      <View className="flex-row items-center gap-3 pt-2">
        <ScoutUiTokenAvatar image={t.image} seed={t.address} size={48} symbol={t.symbol} />
        <View className="flex-1">
          <View className="flex-row flex-wrap gap-2">
            <Text className="text-2xl font-bold text-neutral-900 dark:text-white">{t.name ?? 'Unknown token'}</Text>
            {isFake(verdict) ? <ScoutUiFakeTag /> : null}
          </View>
          <Text className="text-sm text-neutral-500">
            {t.symbol ?? '?'} · {money.format(t.priceUsd)}
            {t.marketCapUsd
              ? ` · mcap ${money.format(t.marketCapUsd)}`
              : t.fdvUsd
                ? ` · FDV ${money.format(t.fdvUsd)}`
                : ''}
          </Text>
        </View>
        <ScoutUiStarButton
          onPress={() =>
            toggleWatch({
              address: t.address,
              image: t.image,
              fake: isFake(verdict),
              insiders: report.degraded ? undefined : snapshotOf(report),
              label: verdict.label,
              name: t.name,
              score: verdict.score,
              symbol: t.symbol,
            })
          }
          watched={watched}
        />
      </View>

      <ScoutUiScoreBadge label={verdict.label} level={verdict.level} score={verdict.score} />
      <ScoutUiScaleLegend verdict={verdict} />
      <Text className="text-center text-xs text-neutral-500">
        {`Checked ${hhmm} · `}
        <Text
          accessibilityRole="button"
          className="font-semibold text-blue-600"
          onPress={() => {
            if (!query.isFetching) void query.refetch()
          }}
        >
          {query.isFetching ? 'Checking…' : 'Re-check'}
        </Text>
      </Text>
      {query.isError && !query.isFetching ? (
        <Text className="text-center text-xs" style={{ color: '#DC2626' }}>
          {`Re-check failed: ${friendlyError(query.error)} Showing the result from ${hhmm}.`}
        </Text>
      ) : null}
      {report.degraded ? <ScoutUiDegradedBanner source={report.source} /> : null}
      {verdict.provisional ? <ScoutUiProvisionalBanner /> : null}
      <Text className="text-center text-base leading-6 text-neutral-700 dark:text-neutral-300">{verdict.summary}</Text>

      <ScoutFeatureActions report={report} verdict={verdict} />

      <ScoutUiSection title="What we checked">
        {verdict.checks.map((c) => (
          <ScoutUiCheckRow check={c} key={c.id} />
        ))}
      </ScoutUiSection>

      <ScoutUiScoreExplain verdict={verdict} />

      {report.pools.length ? (
        <ScoutUiSection title="Where it trades">
          {report.pools.slice(0, 3).map((p) => (
            <View className="flex-row justify-between py-1" key={p.address}>
              <Text className="flex-1 text-neutral-800 dark:text-neutral-200" numberOfLines={1}>
                {p.name}
                {p.dex ? ` · ${p.dex}` : ''}
              </Text>
              <Text className="font-semibold text-neutral-800 dark:text-neutral-200">
                {money.format(p.liquidityUsd)}
              </Text>
            </View>
          ))}
          {report.pools.length > 3 ? (
            <Text className="py-1 text-sm text-neutral-500">
              +{report.pools.length - 3} more {report.pools.length - 3 === 1 ? 'pool' : 'pools'}
            </Text>
          ) : null}
          {typeof t.lockedLiquidityPct === 'number' ? (
            <View className="flex-row justify-between border-t border-neutral-200 pt-2 dark:border-neutral-700">
              <Text className="flex-1 text-neutral-600 dark:text-neutral-400">Locked/burned in the deepest pool</Text>
              <Text className="font-semibold text-neutral-800 dark:text-neutral-200">
                {lockPct(t.lockedLiquidityPct)}
              </Text>
            </View>
          ) : null}
        </ScoutUiSection>
      ) : null}

      {t.topHolders?.length ? (
        <ScoutUiTopHolders established={verdict.established} holders={t.topHolders} linked={t.linkedHolders} />
      ) : null}

      <ScoutFeatureInsiderWatch address={t.address} report={report} />

      <ScoutFeatureRecord memo={memoFor(report, verdict)} />

      <Text className="text-center text-xs leading-5 text-neutral-500">
        {t.linkedHolders
          ? 'A good score is not a guarantee. Linked wallets (funded by the same source) are checked only among the top 10 holders.'
          : 'A good score is not a guarantee. Bundled or linked wallets are not checked yet.'}
      </Text>

      <ScoutUiDisclaimer />
      <ScoutUiAttribution address={t.address} source={report.source} />
    </ShellUiPage>
  )
}

// Share the verdict (image card, text as fallback), or open the swap in Jupiter (our app never touches funds).
function ScoutFeatureActions({ report, verdict }: { report: ScoutReport; verdict: Verdict }) {
  const t = report.token
  const ticker = t.symbol ?? 'token'

  const [confirm, setConfirm] = useState<null | 'high' | 'careful'>(null)
  const go = () => {
    setConfirm(null)
    void Linking.openURL(`https://jup.ag/swap/SOL-${t.address}`).catch(() => {})
  }

  function openJupiter() {
    if (verdict.label === 'High risk') setConfirm('high')
    else if (verdict.label === 'Be careful') setConfirm('careful')
    else go()
  }

  return (
    <View className="w-full gap-2">
      <ScoutFeatureShareVerdict report={report} verdict={verdict} />
      <Button onPress={openJupiter} variant={verdict.label === 'High risk' ? 'danger-soft' : 'outline'}>
        {`Buy ${ticker} on Jupiter ↗`}
      </Button>
      <ScoutFeatureConfirmSheet
        message={
          confirm === 'high'
            ? `${verdict.summary}\n\nYou could lose everything you put into ${ticker}.`
            : 'This token has warning signs. Only trade what you can afford to lose.'
        }
        onCancel={() => setConfirm(null)}
        onConfirm={go}
        safeLabel={confirm === 'high' ? 'Keep me safe' : 'Cancel'}
        riskyLabel={confirm === 'high' ? 'Open anyway' : 'Open Jupiter'}
        title={
          confirm === 'high'
            ? `High-risk token (${verdict.score}/100). Are you sure?`
            : `Be careful — ${verdict.score}/100`
        }
        visible={confirm !== null}
      />
      <Text className="text-center text-xs text-neutral-500">
        The swap opens in Jupiter. Token Scout never touches your funds.
      </Text>
    </View>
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
        const signed = await wallet.signMessages(new TextEncoder().encode(memo))
        if (!signed?.length) throw new Error('The wallet returned no signature.')
        // MWA returns the message followed by the 64-byte ed25519 signature: show the signature itself.
        const proof = getBase58Decoder().decode(signed.length > 64 ? signed.slice(-64) : signed)
        setResult({ ok: true, proof, text: 'Verdict signed by your wallet.' })
      }
    } catch (e) {
      setResult({ ok: false, text: friendlyError(e) })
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
            title={result.ok ? result.text : 'Not completed'}
          />
          {result.signature ? (
            <Text
              className="pt-2 text-center text-sm font-semibold text-blue-600"
              onPress={() =>
                void Linking.openURL(
                  getExplorerUrl({
                    network: { id: cluster.id, url: cluster.url },
                    path: `/tx/${result.signature}`,
                    provider: 'solana',
                  }),
                ).catch(() => {})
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

// Insider Exit Alarm on the report: what the top wallets and linked clusters did since the token was starred.
function ScoutFeatureInsiderWatch({ address, report }: { address: string; report: ScoutReport }) {
  const list = useStore(watchlist)
  const item = list.find((w) => w.address === address)
  if (!item) {
    return (
      <ScoutUiSection title="Insider Exit Alarm">
        <Text className="text-sm leading-5 text-neutral-600 dark:text-neutral-300">
          Star this token and Token Scout remembers who holds it now. On each re-check it alerts you when a top wallet
          or a group of linked wallets starts selling, before the chart shows it.
        </Text>
      </ScoutUiSection>
    )
  }
  const reportAt = Date.parse(report.fetchedAt) || 0
  const live = item.insiders && !report.degraded ? exitsBetween(item.insiders, snapshotOf(report, reportAt)) : []
  const past = (item.exits ?? []).flatMap((e) => e.events.map((ev) => ({ ...ev, at: e.at })))
  const events = [...live.map((ev) => ({ ...ev, at: reportAt })), ...past].slice(0, 6)
  const since = item.insiders ? new Date(item.insiders.at) : null
  return (
    <ScoutUiSection title="Insider Exit Alarm">
      {events.length ? (
        events.map((ev, i) => (
          <View className="gap-0.5 py-1" key={`${ev.kind}-${ev.at}-${i}`}>
            <Text className="font-semibold" style={{ color: LEVEL_COLOR[ev.severity] }}>
              {ev.severity === 'danger' ? '🚨 ' : '⚠️ '}
              {ev.title}
            </Text>
            <Text className="text-sm leading-5 text-neutral-600 dark:text-neutral-300">{ev.detail}</Text>
          </View>
        ))
      ) : (
        <Text className="text-sm leading-5 text-neutral-600 dark:text-neutral-300">
          {since
            ? `Watching ${item.insiders?.holders.length ?? 0} top wallets and ${item.insiders?.groups.length ?? 0} linked groups since ${since.toLocaleDateString('en-US', { day: 'numeric', month: 'short' })}. No insider selling so far.`
            : 'Watching starts with the next check.'}
        </Text>
      )}
    </ScoutUiSection>
  )
}

// Our own bottom sheet instead of the system dialog: the safe choice is the big filled button,
// the risky one is a small red text button under it.
function ScoutFeatureConfirmSheet({
  message,
  onCancel,
  onConfirm,
  riskyLabel,
  safeLabel,
  title,
  visible,
}: {
  message: string
  onCancel: () => void
  onConfirm: () => void
  riskyLabel: string
  safeLabel: string
  title: string
  visible: boolean
}) {
  return (
    <Modal animationType="slide" onRequestClose={onCancel} statusBarTranslucent transparent visible={visible}>
      <Pressable accessibilityLabel="Close" className="flex-1 bg-black/50" onPress={onCancel} />
      <View className="gap-3 rounded-t-3xl bg-white px-5 pb-8 pt-5 dark:bg-neutral-900">
        <View className="h-1 w-10 self-center rounded-full bg-neutral-300 dark:bg-neutral-700" />
        <Text className="text-lg font-semibold text-red-600 dark:text-red-400">{title}</Text>
        <Text className="text-base text-neutral-700 dark:text-neutral-300">{message}</Text>
        <Button onPress={onCancel}>{safeLabel}</Button>
        <Pressable accessibilityRole="button" className="items-center py-2" onPress={onConfirm}>
          <Text className="text-base font-medium text-red-600 dark:text-red-400">{riskyLabel}</Text>
        </Pressable>
      </View>
    </Modal>
  )
}
