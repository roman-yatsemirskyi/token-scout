import { friendlyError } from '@/features/scout/api'

// Same wording as the token reports: network trouble ("fetch failed: java.net.UnknownHostException …")
// becomes "No internet connection…", timeouts "The server is taking too long…", anything else as is.
export function formatError(error: unknown) {
  return friendlyError(error)
}
