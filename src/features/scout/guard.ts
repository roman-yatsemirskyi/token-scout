import * as LocalAuthentication from 'expo-local-authentication'

export type GuardResult = { ok: true; method: 'biometric' | 'none' } | { ok: false; reason: string }

/**
 * Asks the phone owner to confirm with fingerprint / face / screen lock before any wallet request.
 * A stolen unlocked phone cannot sign in your name. Devices without any lock are allowed through, but flagged.
 */
export async function confirmOwner(action: string): Promise<GuardResult> {
  const [hasHardware, enrolled] = await Promise.all([
    LocalAuthentication.hasHardwareAsync(),
    LocalAuthentication.isEnrolledAsync(),
  ])
  const level = await LocalAuthentication.getEnrolledLevelAsync()
  if (!hasHardware && level === LocalAuthentication.SecurityLevel.NONE) return { ok: true, method: 'none' }
  if (!enrolled && level === LocalAuthentication.SecurityLevel.NONE) return { ok: true, method: 'none' }
  const r = await LocalAuthentication.authenticateAsync({
    cancelLabel: 'Cancel',
    disableDeviceFallback: false,
    promptMessage: `Confirm it's you: ${action}`,
  })
  if (r.success) return { ok: true, method: 'biometric' }
  return {
    ok: false,
    reason: r.error === 'user_cancel' ? 'Cancelled — nothing was signed.' : 'Not confirmed — nothing was signed.',
  }
}
