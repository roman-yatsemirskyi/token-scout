import { CameraView, useCameraPermissions } from 'expo-camera'
import { Button } from 'heroui-native/button'
import { useRef, useState } from 'react'
import { Modal, Text, View } from 'react-native'

import { extractAddress } from './api'

const NO_ADDRESS = 'That QR code has no Solana token address.'

// Scan a QR code (token page, explorer link, plain address) and hand the token address back.
export function ScoutFeatureQr({ onAddress }: { onAddress: (address: string) => void }) {
  const [open, setOpen] = useState(false)
  const [hint, setHint] = useState<string | null>(null)
  const [permission, requestPermission] = useCameraPermissions()
  const handled = useRef(false)

  async function start() {
    setHint(null)
    handled.current = false
    if (!permission?.granted) {
      const r = await requestPermission()
      if (!r.granted) {
        setHint(
          r.canAskAgain
            ? 'Camera permission is needed to scan a QR code.'
            : 'Camera access is blocked for Token Scout. Allow it in system settings to scan QR codes.',
        )
        return
      }
    }
    setOpen(true)
  }

  return (
    <>
      <Button onPress={() => void start()} variant="outline">
        Scan QR code
      </Button>
      {hint ? <Text className="text-sm text-red-600">{hint}</Text> : null}
      <Modal animationType="slide" onRequestClose={() => setOpen(false)} visible={open}>
        <View className="flex-1 bg-black">
          <CameraView
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            facing="back"
            onBarcodeScanned={({ data }) => {
              if (handled.current) return
              const address = extractAddress(data)
              if (!address) {
                // onBarcodeScanned fires for every camera frame: set the hint once, not 30 times a second.
                setHint((h) => (h === NO_ADDRESS ? h : NO_ADDRESS))
                return
              }
              handled.current = true
              setOpen(false)
              onAddress(address)
            }}
            style={{ flex: 1 }}
          />
          <View className="absolute bottom-0 left-0 right-0 gap-3 bg-black/70 p-6 pb-10">
            <Text className="text-center text-base text-white">Point the camera at a QR code with a token address</Text>
            {hint ? <Text className="text-center text-sm text-red-400">{hint}</Text> : null}
            <Button onPress={() => setOpen(false)} variant="secondary">
              Cancel
            </Button>
          </View>
        </View>
      </Modal>
    </>
  )
}
