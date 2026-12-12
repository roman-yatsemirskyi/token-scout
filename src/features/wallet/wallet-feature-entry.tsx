import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { useToast } from 'heroui-native/toast'
import { Text, View } from 'react-native'

import { useSiwsConnect } from '@/features/seeker/use-siws-connect'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { WalletFeatureConnected } from '@/features/wallet/wallet-feature-connected'
import { WalletUiConnectButton } from '@/features/wallet/ui/wallet-ui-connect-button'
import { ellipsify } from '@/features/wallet/util/ellipsify'

const SIGN_IN_TOAST_ID = 'wallet-sign-in-result'

export function WalletFeatureEntry() {
  const wallet = useMobileWallet()
  const { account, connect } = wallet
  const siwsConnect = useSiwsConnect()
  const { toast } = useToast()

  // Primary path: Connect = Sign In With Solana (one wallet prompt: authorize + sign the SIWS message).
  async function connectWithSignIn() {
    const outcome = await siwsConnect()
    toast.show(
      outcome.kind === 'signed-in'
        ? {
            description: `Signed in as ${ellipsify(outcome.address)}. Signature verified ${
              outcome.verifiedBy === 'server' ? 'on this device and by the server' : 'on this device'
            }.`,
            duration: 4000,
            id: SIGN_IN_TOAST_ID,
            label: 'Signed in with Solana',
            placement: 'top',
            variant: 'success',
          }
        : {
            description:
              'Connected. This wallet does not support Sign In With Solana, so there is no signature to show.',
            duration: 6000,
            id: SIGN_IN_TOAST_ID,
            label: 'Connected without sign-in',
            placement: 'top',
            variant: 'warning',
          },
    )
  }

  return (
    <ShellUiPage>
      {account ? (
        <WalletFeatureConnected account={account} wallet={wallet} />
      ) : (
        <View className="gap-3">
          <WalletUiConnectButton connect={connectWithSignIn} size="lg">
            Connect &amp; sign in
          </WalletUiConnectButton>
          <Text className="text-center text-sm leading-5 text-neutral-600 dark:text-neutral-400">
            One wallet prompt: connect and Sign In With Solana. Signing is free and moves no funds. With a Seeker we
            also show your Seeker Genesis Token, .skr name and SKR balance.
          </Text>
          <WalletUiConnectButton connect={connect} size="sm" variant="ghost">
            Connect without signing in
          </WalletUiConnectButton>
        </View>
      )}
    </ShellUiPage>
  )
}
