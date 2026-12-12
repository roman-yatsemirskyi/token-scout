import { Button, type ButtonRootProps } from 'heroui-native/button'
import { useToast } from 'heroui-native/toast'
import { type PropsWithChildren, useRef, useState } from 'react'

import { formatError } from '@/features/wallet/util/format-error'

const WALLET_CONNECT_TOAST_ID = 'wallet-connect-error'

function getErrorCode(error: unknown) {
  if (error !== null && typeof error === 'object' && 'code' in error) {
    return String(error.code)
  }

  return ''
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.message
  }

  if (error !== null && typeof error === 'object' && 'message' in error) {
    return String(error.message)
  }

  return typeof error === 'string' ? error : ''
}

export function isWalletConnectionCanceled(error: unknown) {
  const code = getErrorCode(error)
  const message = getErrorMessage(error)

  return (
    code === 'ERROR_ASSOCIATION_CANCELLED' ||
    code === 'Session not established: Local association cancelled by user' ||
    message.includes('CancellationException') ||
    message.includes('Local association cancelled by user')
  )
}

/** The user tapped Decline in the wallet (MWA -1 authorization failed / -3 not signed). Not an app error. */
export function isWalletRequestDeclined(error: unknown) {
  const code = getErrorCode(error)
  const message = getErrorMessage(error)
  return (
    code === 'ERROR_AUTHORIZATION_FAILED' ||
    code === 'ERROR_NOT_SIGNED' ||
    code === '-1' ||
    code === '-3' ||
    /authorization request failed|not signed|declined/i.test(message)
  )
}

export function isNoWalletInstalled(error: unknown) {
  return (
    getErrorCode(error) === 'ERROR_WALLET_NOT_FOUND' || getErrorMessage(error).includes('Found no installed wallet')
  )
}

export function WalletUiConnectButton({
  children = 'Connect wallet',
  connect,
  size,
  variant,
}: PropsWithChildren<{
  connect: () => Promise<unknown>
  size?: ButtonRootProps['size']
  variant?: ButtonRootProps['variant']
}>) {
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)

  async function handleConnect() {
    // A second tap while the wallet sheet is opening would start a second association.
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      toast.hide(WALLET_CONNECT_TOAST_ID)
      await connect()
    } catch (error) {
      const declined = isWalletRequestDeclined(error)
      const isCanceled = isWalletConnectionCanceled(error) || declined
      const noWallet = isNoWalletInstalled(error)

      // Timed and at the top: a persistent toast at the bottom could not be dismissed and covered the tab bar
      // (QA 12, bug B3). "Try again" is pointless when no wallet app is installed, so it is not offered then.
      toast.show({
        ...(noWallet
          ? {}
          : {
              actionLabel: 'Try again',
              onActionPress: ({ hide }: { hide: (id?: string | string[]) => void }) => {
                hide(WALLET_CONNECT_TOAST_ID)
                void handleConnect()
              },
            }),
        description: noWallet
          ? 'Install a Solana wallet app that supports Mobile Wallet Adapter (for example Phantom or Solflare; Seeker has one built in), then try again. Token checks work without a wallet.'
          : declined
            ? 'You declined in the wallet. Nothing was connected or signed.'
            : isCanceled
              ? 'The wallet connection request was dismissed before authorization completed.'
              : formatError(error),
        duration: 6000,
        id: WALLET_CONNECT_TOAST_ID,
        label: noWallet
          ? 'No wallet app found'
          : isCanceled
            ? 'Wallet connection canceled'
            : 'Could not connect wallet',
        placement: 'top',
        variant: isCanceled || noWallet ? 'warning' : 'danger',
      })
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  return (
    <Button isDisabled={busy} size={size} variant={variant} onPress={() => void handleConnect()}>
      {busy ? 'Opening wallet…' : children}
    </Button>
  )
}
