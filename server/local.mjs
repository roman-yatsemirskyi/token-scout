// Local run for development and tests: node server/local.mjs  (PORT=8787)
import http from 'node:http'
import fs from 'node:fs'
import { handle } from './handler.mjs'

// Load server/.env (COINGECKO_API_KEY=...) — the file is git-ignored and never shipped in the app.
try {
  for (const line of fs.readFileSync(new URL('./.env', import.meta.url), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z_]+)=(.*)$/)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim()
  }
} catch {}

const port = Number(process.env.PORT || 8787)
http
  .createServer(async (req, res) => {
    const r = await handle(new Request(`http://localhost:${port}${req.url}`))
    res.writeHead(r.status, Object.fromEntries(r.headers))
    res.end(await r.text())
  })
  .listen(port, () =>
    console.log(
      `token-scout proxy on http://localhost:${port} (coingecko ${process.env.COINGECKO_API_KEY ? 'pro key' : 'public'})`,
    ),
  )
