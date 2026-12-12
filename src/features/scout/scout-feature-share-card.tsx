import Ionicons from '@expo/vector-icons/Ionicons'
import * as Sharing from 'expo-sharing'
import { Button } from 'heroui-native/button'
import { type ComponentRef, useRef, useState } from 'react'
import { Modal, Pressable, ScrollView, Share, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { captureRef } from 'react-native-view-shot'

import { shareTextFor, type Check, type ScoutReport, type Verdict } from './risk'
import { LEVEL_COLOR, ScoutUiTokenAvatar, secondName } from './scout-ui'

// The verdict as a picture: one card that reads at a glance in a chat or on X (score in the level color,
// the three main reasons, source and date). The card has its own fixed dark palette, so the image looks the
// same whatever theme the phone uses. Text share stays as the fallback.

const CARD = {
  bg: '#0B1220',
  border: '#1E293B',
  muted: '#94A3B8',
  text: '#F8FAFC',
  tint: '#38BDF8',
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function cardDate(iso: string): string {
  const d = new Date(Number.isFinite(Date.parse(iso)) ? iso : Date.now())
  const h = d.getHours() % 12 || 12
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}, ${h}:${mm} ${d.getHours() < 12 ? 'AM' : 'PM'}`
}

// Red flags first (the checks are already sorted: critical, danger, warn...). No flags: the strongest
// "ok" checks, so a clean token still shows why it looks fine.
export function cardReasons(verdict: Verdict): { flags: boolean; items: Check[] } {
  const flags = verdict.checks.filter((c) => c.level === 'danger' || c.level === 'warn').slice(0, 3)
  if (flags.length) return { flags: true, items: flags }
  return { flags: false, items: verdict.checks.filter((c) => c.level === 'ok').slice(0, 3) }
}

function VerdictCard({ report, verdict }: { report: ScoutReport; verdict: Verdict }) {
  const t = report.token
  const color = LEVEL_COLOR[verdict.level]
  const { flags, items } = cardReasons(verdict)
  return (
    <View style={{ backgroundColor: CARD.bg, borderColor: CARD.border, borderRadius: 24, borderWidth: 1, padding: 20 }}>
      <View style={{ alignItems: 'center', flexDirection: 'row', gap: 8 }}>
        <Ionicons color={CARD.tint} name="shield-checkmark" size={22} />
        <Text style={{ color: CARD.text, fontSize: 16, fontWeight: '800', letterSpacing: 0.3 }}>Token Scout</Text>
        <Text style={{ color: CARD.muted, fontSize: 12, marginLeft: 'auto' }}>Solana token check</Text>
      </View>

      <View style={{ alignItems: 'center', flexDirection: 'row', gap: 12, marginTop: 18 }}>
        <ScoutUiTokenAvatar image={t.image} seed={t.address} size={44} symbol={t.symbol} />
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ color: CARD.text, fontSize: 22, fontWeight: '800' }}>
            {t.symbol ?? t.name ?? 'Unknown token'}
          </Text>
          <Text numberOfLines={1} style={{ color: CARD.muted, fontSize: 12 }}>
            {secondName(t.symbol, t.name) ? `${t.name} · ` : ''}
            {`${t.address.slice(0, 6)}…${t.address.slice(-6)}`}
          </Text>
        </View>
      </View>

      <View
        style={{
          alignItems: 'center',
          backgroundColor: `${color}1F`,
          borderColor: color,
          borderRadius: 18,
          borderWidth: 2,
          flexDirection: 'row',
          gap: 14,
          marginTop: 16,
          paddingHorizontal: 16,
          paddingVertical: 12,
        }}
      >
        <Text style={{ color, fontSize: 56, fontWeight: '900', lineHeight: 62 }}>{verdict.score}</Text>
        <View style={{ flex: 1 }}>
          <Text style={{ color: CARD.muted, fontSize: 12 }}>out of 100</Text>
          <Text style={{ color, fontSize: 26, fontWeight: '900' }}>{verdict.label}</Text>
        </View>
      </View>

      <Text style={{ color: CARD.muted, fontSize: 11, fontWeight: '700', letterSpacing: 1, marginTop: 16 }}>
        {flags ? 'MAIN RED FLAGS' : 'NO RED FLAGS FOUND'}
      </Text>
      <View style={{ gap: 8, marginTop: 8 }}>
        {items.map((c) => (
          <View key={c.id} style={{ alignItems: 'flex-start', flexDirection: 'row', gap: 8 }}>
            <Ionicons
              color={LEVEL_COLOR[c.level]}
              name={c.level === 'ok' ? 'checkmark-circle' : c.level === 'danger' ? 'alert-circle' : 'warning'}
              size={18}
              style={{ marginTop: 1 }}
            />
            <Text style={{ color: CARD.text, flex: 1, fontSize: 15, lineHeight: 20 }}>
              {c.critical ? 'CRITICAL: ' : ''}
              {c.title}
            </Text>
          </View>
        ))}
      </View>

      <View style={{ borderTopColor: CARD.border, borderTopWidth: 1, marginTop: 18, paddingTop: 10 }}>
        <Text style={{ color: CARD.muted, fontSize: 12 }}>Checked with Token Scout · Data: CoinGecko</Text>
        <Text style={{ color: CARD.muted, fontSize: 12 }}>{cardDate(report.fetchedAt)} · not financial advice</Text>
      </View>
    </View>
  )
}

// "Share verdict": a sheet with the card preview, "Share image" (PNG → system share) and "Share as text".
// The captured view is the visible preview, so the image is exactly what the user sees.
export function ScoutFeatureShareVerdict({ report, verdict }: { report: ScoutReport; verdict: Verdict }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const cardRef = useRef<ComponentRef<typeof View>>(null)
  const insets = useSafeAreaInsets()
  const ticker = report.token.symbol ?? 'token'

  function shareText() {
    Share.share({ message: shareTextFor(report, verdict), title: `Token Scout: ${ticker}` }).catch(() => {})
  }

  async function shareImage() {
    setBusy(true)
    setNote(null)
    try {
      if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device')
      const uri = await captureRef(cardRef, {
        fileName: `token-scout-${ticker.replace(/[^A-Za-z0-9]/g, '').slice(0, 16) || 'verdict'}`,
        format: 'png',
        quality: 1,
        result: 'tmpfile',
      })
      await Sharing.shareAsync(uri, {
        dialogTitle: `Token Scout: ${ticker}`,
        mimeType: 'image/png',
        UTI: 'public.png',
      })
    } catch {
      // Capture or the share sheet failed: offer the text version instead of a silent nothing.
      setNote('Could not make the image. Share as text instead.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Button
        onPress={() => {
          setNote(null)
          setOpen(true)
        }}
        variant="secondary"
      >
        Share verdict
      </Button>
      <Modal
        animationType="slide"
        onRequestClose={() => setOpen(false)}
        navigationBarTranslucent
        statusBarTranslucent
        transparent
        visible={open}
      >
        <Pressable
          accessibilityLabel="Close"
          onPress={() => setOpen(false)}
          style={{ backgroundColor: 'rgba(0,0,0,0.6)', flex: 1 }}
        />
        {/* The sheet follows the app theme (heroui buttons read well on it); only the card has its own palette. */}
        <View
          className="bg-white dark:bg-neutral-950"
          style={{
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            gap: 12,
            maxHeight: '92%',
            padding: 16,
            paddingBottom: 16 + insets.bottom,
          }}
        >
          <View style={{ alignItems: 'center', flexDirection: 'row' }}>
            <Text className="flex-1 text-lg font-bold text-neutral-900 dark:text-white">Share verdict</Text>
            <Pressable
              accessibilityLabel="Close"
              accessibilityRole="button"
              hitSlop={12}
              onPress={() => setOpen(false)}
            >
              <Ionicons color="#737373" name="close" size={24} />
            </Pressable>
          </View>
          {/* collapsable={false}: Android must keep a real native view here, or there is nothing to capture. */}
          {/* Scrolls on short screens so the buttons stay reachable; the capture is the card view itself. */}
          <ScrollView bounces={false} style={{ flexShrink: 1 }}>
            <View collapsable={false} ref={cardRef} style={{ backgroundColor: CARD.bg, borderRadius: 24 }}>
              <VerdictCard report={report} verdict={verdict} />
            </View>
          </ScrollView>
          {note ? <Text className="text-center text-sm text-red-600">{note}</Text> : null}
          <Button isDisabled={busy} onPress={() => void shareImage()}>
            {busy ? 'Preparing image…' : 'Share image'}
          </Button>
          <Button onPress={shareText} variant="outline">
            Share as text
          </Button>
        </View>
      </Modal>
    </>
  )
}
