import { handle } from '../handler.mjs'

// Vercel Function: the CoinGecko key lives only in the project's environment variables.
export function GET(request) {
  return handle(request, process.env)
}
