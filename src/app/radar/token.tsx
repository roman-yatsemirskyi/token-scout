import { useLocalSearchParams } from 'expo-router'

import { ScoutFeatureReport } from '@/features/scout/scout-feature-report'

// Full report opened from the Radar tab (/radar/token). Lives in the radar stack so "back" returns to the radar list
// (the Scout tab has its own /report screen rendering the same component).
export default function RadarToken() {
  const { address } = useLocalSearchParams<{ address: string }>()
  return <ScoutFeatureReport address={String(address ?? '')} />
}
