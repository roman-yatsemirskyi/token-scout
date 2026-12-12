import { handleSeeker } from '../../seeker.mjs'

// Vercel Function: SEEKER_HMAC_SECRET and SOLANA_RPC live only in the project's environment variables.
export function POST(request) {
  return handleSeeker(request, process.env)
}
export function OPTIONS(request) {
  return handleSeeker(request, process.env)
}
export function GET(request) {
  return handleSeeker(request, process.env)
}
