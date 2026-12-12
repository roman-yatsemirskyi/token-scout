import Ionicons from '@expo/vector-icons/Ionicons'
import { useStore } from '@nanostores/react'
import { Account } from '@wallet-ui/react-native-kit'
import { Card } from 'heroui-native/card'
import { Chip } from 'heroui-native/chip'
import { useToast } from 'heroui-native/toast'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { clearSeekerSession, seekerSession } from '@/features/seeker/seeker-session-store'
import { useSeekerGenesisTokens, useSkrName } from '@/features/seeker/use-seeker-data'
import { useTheme } from '@/features/shell/data-access/use-theme'
import { ellipsify } from '@/features/wallet/util/ellipsify'
import { formatError } from '@/features/wallet/util/format-error'

const WALLET_DISCONNECT_TOAST_ID = 'wallet-disconnect-error'

export function WalletFeatureAccount({ account, disconnect }: { account: Account; disconnect: () => Promise<void> }) {
  const label = account.label ?? 'Mobile wallet'
  const { tintColor } = useTheme()
  const { toast } = useToast()
  const [isDisconnecting, setIsDisconnecting] = useState(false)
  // .skr name shown beside the address, never instead of it: a non-primary name can be pushed onto any wallet.
  const { data: skrName } = useSkrName(account.address)
  const { data: genesisTokens } = useSeekerGenesisTokens(account.address)
  const isSeekerVerified = (genesisTokens?.length ?? 0) > 0
  const session = useStore(seekerSession)
  const signedIn = session?.address === account.address

  async function handleDisconnect() {
    if (isDisconnecting) {
      return
    }

    setIsDisconnecting(true)
    try {
      toast.hide(WALLET_DISCONNECT_TOAST_ID)
      await disconnect()
      clearSeekerSession()
    } catch (error) {
      toast.show({
        description: formatError(error),
        id: WALLET_DISCONNECT_TOAST_ID,
        label: 'Could not disconnect wallet',
        placement: 'top',
        variant: 'danger',
      })
    } finally {
      setIsDisconnecting(false)
    }
  }

  return (
    <Card className="gap-2 p-5">
      <View className="flex-row items-center gap-2">
        <Ionicons color={tintColor} name="wallet-outline" size={22} />
        <Card.Title className="flex-1 text-xl font-bold">{label}</Card.Title>
        <Pressable
          accessibilityLabel="Disconnect wallet"
          accessibilityRole="button"
          className="items-center justify-center rounded-full"
          disabled={isDisconnecting}
          onPress={() => void handleDisconnect()}
        >
          <Ionicons color={tintColor} name="power" size={18} />
        </Pressable>
      </View>
      {skrName ? (
        <Text className="text-lg font-semibold text-neutral-900 dark:text-white" selectable>
          {skrName.name}
        </Text>
      ) : null}
      <Card.Description className="leading-relaxed" selectable>
        {ellipsify(account.address)}
      </Card.Description>
      {isSeekerVerified || signedIn ? (
        <View className="flex-row flex-wrap gap-2">
          {signedIn ? (
            <Chip color="accent" size="sm" variant="soft">
              Signed in
            </Chip>
          ) : null}
          {isSeekerVerified ? (
            <Chip color="success" size="sm" variant="soft">
              Seeker verified
            </Chip>
          ) : null}
        </View>
      ) : null}
    </Card>
  )
}
