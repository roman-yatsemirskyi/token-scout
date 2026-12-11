import Ionicons from '@expo/vector-icons/Ionicons'
import { Card } from 'heroui-native/card'
import { Linking, Pressable, Text, View } from 'react-native'

import type { Check, Level } from './risk'

export const LEVEL_COLOR: Record<Level, string> = {
  danger: '#DC2626',
  ok: '#16A34A',
  unknown: '#6B7280',
  warn: '#D97706',
}

const LEVEL_ICON: Record<Level, 'alert-circle' | 'checkmark-circle' | 'help-circle' | 'warning'> = {
  danger: 'alert-circle',
  ok: 'checkmark-circle',
  unknown: 'help-circle',
  warn: 'warning',
}

export function ScoutUiScoreBadge({ label, level, score }: { label: string; level: Level; score: number }) {
  const color = LEVEL_COLOR[level]
  return (
    <View className="items-center gap-1">
      <View
        className="h-28 w-28 items-center justify-center rounded-full"
        style={{ borderColor: color, borderWidth: 6 }}
      >
        <Text className="text-4xl font-bold" style={{ color }}>
          {score}
        </Text>
        <Text className="text-xs text-neutral-500">/ 100</Text>
      </View>
      <Text className="text-2xl font-bold" style={{ color }}>
        {label}
      </Text>
    </View>
  )
}

export function ScoutUiCheckRow({ check }: { check: Check }) {
  const color = LEVEL_COLOR[check.level]
  return (
    <View className="flex-row gap-3 py-2">
      <Ionicons color={color} name={LEVEL_ICON[check.level]} size={22} style={{ marginTop: 1 }} />
      <View className="flex-1 gap-0.5">
        <Text className="text-base font-semibold text-neutral-900 dark:text-white">{check.title}</Text>
        <Text className="text-sm leading-5 text-neutral-600 dark:text-neutral-400">{check.detail}</Text>
      </View>
    </View>
  )
}

export function ScoutUiSection({ children, title }: { children: React.ReactNode; title: string }) {
  return (
    <Card className="w-full gap-2 p-4">
      <Card.Body className="gap-1">
        <Card.Title className="pb-1 text-lg font-bold">{title}</Card.Title>
        {children}
      </Card.Body>
    </Card>
  )
}

// CoinGecko attribution (required wherever CoinGecko data is shown).
export function ScoutUiAttribution({ address }: { address?: string }) {
  const url = address
    ? `https://www.geckoterminal.com/solana/tokens/${address}`
    : 'https://www.coingecko.com/en/api'
  return (
    <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(url)}>
      <Text className="py-2 text-center text-xs text-neutral-500">
        Data provided by <Text className="font-semibold text-[#8DC63F]">CoinGecko</Text> · tap to view source
      </Text>
    </Pressable>
  )
}
