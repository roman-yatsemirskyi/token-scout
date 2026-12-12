// Pure helpers (no React Native imports) so they can be tested under plain Node.

export function formatTokenAmount(amount: bigint, decimals: number) {
  const base = 10n ** BigInt(decimals)
  const whole = amount / base
  const frac = amount % base
  // Manual grouping: BigInt#toLocaleString support varies across JS engines (Hermes).
  const wholeText = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  if (frac === 0n) return wholeText
  // Two decimals are plenty for a balance line; never round a non-zero dust balance to "0".
  const fracText = frac.toString().padStart(decimals, '0').slice(0, 2).replace(/0+$/, '')
  return fracText ? `${wholeText}.${fracText}` : whole === 0n ? `<0.01` : wholeText
}
