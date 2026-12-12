import Ionicons from '@expo/vector-icons/Ionicons'
import { useStore } from '@nanostores/react'
import type { Account } from '@wallet-ui/react-native-kit'
import { Button } from 'heroui-native/button'
import { Card } from 'heroui-native/card'
import { Chip } from 'heroui-native/chip'
import { useToast } from 'heroui-native/toast'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { useTheme } from '@/features/shell/data-access/use-theme'
import { seekerSession } from '@/features/seeker/seeker-session-store'
import { signedMessageText } from '@/features/seeker/seeker-siws'
import { useSeekerGenesisTokens, useSkrBalance, useSkrName } from '@/features/seeker/use-seeker-data'
import { useSiwsConnect } from '@/features/seeker/use-siws-connect'
import { isWalletConnectionCanceled, isWalletRequestDeclined } from '@/features/wallet/ui/wallet-ui-connect-button'
import { ellipsify } from '@/features/wallet/util/ellipsify'
import { formatError } from '@/features/wallet/util/format-error'

const SEEKER_TOAST_ID = 'seeker-sign-in'

function Row({
  children,
  icon,
  title,
}: {
  children: React.ReactNode
  icon: keyof typeof Ionicons.glyphMap
  title: string
}) {
  const { tintColor } = useTheme()
  return (
    <View className="flex-row gap-3">
      <Ionicons color={tintColor} name={icon} size={18} style={{ marginTop: 2 }} />
      <View className="flex-1 gap-1">
        <Text className="text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
          {title}
        </Text>
        {children}
      </View>
    </View>
  )
}

function Muted({ children }: { children: React.ReactNode }) {
  return <Text className="text-sm leading-5 text-neutral-600 dark:text-neutral-400">{children}</Text>
}

function Strong({ children }: { children: React.ReactNode }) {
  return (
    <Text className="text-base font-semibold text-neutral-900 dark:text-white" selectable>
      {children}
    </Text>
  )
}

function RetryLink({ busy, onPress }: { busy: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" disabled={busy} onPress={onPress}>
      <Text className="text-sm font-semibold text-blue-600 dark:text-blue-400">{busy ? 'Checking…' : 'Retry'}</Text>
    </Pressable>
  )
}

/** Seeker features on the Wallet screen: SIWS status, Seeker Genesis Token badge, .skr name, SKR balance. */
export function SeekerFeatureCard({ account }: { account: Account }) {
  const { tintColor } = useTheme()
  const { toast } = useToast()
  const session = useStore(seekerSession)
  const siwsConnect = useSiwsConnect()
  const [signing, setSigning] = useState(false)
  const [showMessage, setShowMessage] = useState(false)
  const name = useSkrName(account.address)
  const genesis = useSeekerGenesisTokens(account.address)
  const skr = useSkrBalance(account.address)

  const signedIn = session && session.address === account.address ? session : null
  const displayName = name.data?.name ?? ellipsify(account.address)

  async function handleSignIn() {
    if (signing) return
    setSigning(true)
    toast.hide(SEEKER_TOAST_ID)
    try {
      const outcome = await siwsConnect({ address: account.address })
      toast.show(
        outcome.kind === 'signed-in'
          ? {
              description:
                outcome.verifiedBy === 'server'
                  ? 'Signature checked on this device and by the Token Scout server.'
                  : 'Signature checked on this device (ed25519).',
              duration: 4000,
              id: SEEKER_TOAST_ID,
              label: 'Signed in with Solana',
              placement: 'top',
              variant: 'success',
            }
          : {
              description: 'This wallet connected but does not support Sign In With Solana.',
              duration: 6000,
              id: SEEKER_TOAST_ID,
              label: 'Sign-in not supported',
              placement: 'top',
              variant: 'warning',
            },
      )
    } catch (error) {
      const canceled = isWalletConnectionCanceled(error) || isWalletRequestDeclined(error)
      toast.show({
        description: canceled ? 'The sign-in request was dismissed in the wallet.' : formatError(error),
        duration: 6000,
        id: SEEKER_TOAST_ID,
        label: canceled ? 'Sign-in canceled' : 'Could not sign in',
        placement: 'top',
        variant: canceled ? 'warning' : 'danger',
      })
    } finally {
      setSigning(false)
    }
  }

  const tokens = genesis.data ?? []

  return (
    <Card className="gap-4 p-5">
      <View className="flex-row items-center gap-2">
        <Ionicons color={tintColor} name="phone-portrait-outline" size={22} />
        <Card.Title className="flex-1 text-xl font-bold">Seeker</Card.Title>
        {tokens.length > 0 ? (
          <Chip color="success" size="sm" variant="soft">
            Seeker verified
          </Chip>
        ) : null}
      </View>

      <Row icon="finger-print-outline" title="Sign In With Solana">
        {signedIn ? (
          <>
            <Strong>Signed in as {displayName}</Strong>
            {name.data ? <Muted>{ellipsify(account.address)}</Muted> : null}
            <Muted>
              {signedIn.verifiedBy === 'server'
                ? 'Signature verified on this device and by the Token Scout server.'
                : 'Signature verified on this device (ed25519, key derived from the address).'}
            </Muted>
            <Pressable accessibilityRole="button" onPress={() => setShowMessage((v) => !v)}>
              <Text className="text-sm font-semibold text-blue-600 dark:text-blue-400">
                {showMessage ? 'Hide signed message' : 'Show signed message'}
              </Text>
            </Pressable>
            {showMessage ? (
              <Text
                className="rounded-md bg-neutral-100 p-2 font-mono text-xs leading-5 text-neutral-700 dark:bg-neutral-900 dark:text-neutral-300"
                selectable
              >
                {signedMessageText(new Uint8Array(signedIn.signedMessage))}
              </Text>
            ) : null}
          </>
        ) : (
          <>
            <Muted>Connected, not signed in. Signing proves you own this wallet; it is free and moves no funds.</Muted>
            <Button
              className="self-start"
              isDisabled={signing}
              size="sm"
              variant="secondary"
              onPress={() => void handleSignIn()}
            >
              {signing ? 'Opening wallet…' : 'Sign in with Solana'}
            </Button>
          </>
        )}
      </Row>

      <Row icon="shield-checkmark-outline" title="Seeker Genesis Token">
        {genesis.isPending ? (
          <Muted>Checking onchain…</Muted>
        ) : genesis.isError && !genesis.data ? (
          <View className="flex-row items-center gap-3">
            <Muted>Couldn&apos;t check right now (network).</Muted>
            <RetryLink busy={genesis.isFetching} onPress={() => void genesis.refetch()} />
          </View>
        ) : tokens.length > 0 ? (
          <>
            <Strong>
              {tokens.length === 1 ? `Genesis Token #${tokens[0].memberNumber}` : `${tokens.length} Genesis Tokens`}
            </Strong>
            <Muted>This wallet holds the token minted once per Seeker device.</Muted>
          </>
        ) : (
          <Muted>None in this wallet. Everything else in Token Scout works the same on any phone.</Muted>
        )}
      </Row>

      <Row icon="at-outline" title=".skr name">
        {name.isPending ? (
          <Muted>Looking up…</Muted>
        ) : name.isError && !name.data ? (
          <View className="flex-row items-center gap-3">
            <Muted>Couldn&apos;t look it up right now.</Muted>
            <RetryLink busy={name.isFetching} onPress={() => void name.refetch()} />
          </View>
        ) : name.data ? (
          <>
            <Strong>{name.data.name}</Strong>
            <Muted>
              {name.data.isPrimary ? 'Primary name of this wallet' : 'Owned by this wallet (not set as primary)'}
            </Muted>
          </>
        ) : (
          <Muted>No .skr name for this wallet.</Muted>
        )}
      </Row>

      <Row icon="diamond-outline" title="SKR balance">
        {skr.isPending ? (
          <Muted>Loading…</Muted>
        ) : skr.isError && !skr.data ? (
          <View className="flex-row items-center gap-3">
            <Muted>Couldn&apos;t load the balance right now.</Muted>
            <RetryLink busy={skr.isFetching} onPress={() => void skr.refetch()} />
          </View>
        ) : (
          <>
            <Strong>{skr.data?.uiAmount ?? '0'} SKR</Strong>
            <Muted>Mainnet, in this wallet (staked SKR not included).</Muted>
          </>
        )}
      </Row>
    </Card>
  )
}
