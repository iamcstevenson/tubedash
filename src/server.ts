import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config } from './config.ts'
import { handleApi, HttpError } from './api.ts'
import { startPolling } from './feeds.ts'
import { startSummarizer } from './summarize.ts'
import { startSignIn, finishSignIn } from './youtube.ts'
import { authEnabled, initAuth, loginRoute, signedIn, signOut } from './auth.ts'

// Listening beyond this machine without a password would let anyone who can reach it act as you
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1'])
if (!LOOPBACK.has(config.host) && !authEnabled()) {
  console.error(`HOST=${config.host} makes Tubedash reachable from other machines. Set TUBEDASH_PASSWORD in .env first, or use HOST=127.0.0.1 with Tailscale (see the README).`)
  process.exit(1)
}
initAuth()

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url))
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
}

// Only answer requests addressed to this machine by name, so other websites can't reach it.
// Extra names (e.g. a Tailscale hostname) can be added with ALLOWED_HOSTS=name1,name2
const allowedHosts = new Set([`127.0.0.1:${config.port}`, `localhost:${config.port}`, ...config.allowedHosts])

// ALLOWED_HOSTS names may leave out the port (Tailscale serves Tubedash on :8443)
const hostOk = (host: string) => allowedHosts.has(host) || allowedHosts.has(host.replace(/:\d+$/, ''))

function hostAllowed(req: IncomingMessage) {
  return hostOk(req.headers.host ?? '')
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

// A Takeout subscriptions.csv with thousands of channels is still well under this
const MAX_BODY_BYTES = 2 * 1024 * 1024

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = []
  let size = 0
  for await (const c of req) {
    size += (c as Buffer).length
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'Request too large')
    chunks.push(c as Buffer)
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  try {
    return raw ? JSON.parse(raw) : {}
  } catch {
    throw new HttpError(400, 'Invalid JSON')
  }
}

async function serveStatic(pathname: string, res: ServerResponse) {
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1)
  const file = normalize(join(PUBLIC_DIR, rel))
  if (!file.startsWith(PUBLIC_DIR)) return send(res, 403, { error: 'Forbidden' })
  try {
    const data = await readFile(file)
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' })
    res.end(data)
  } catch {
    send(res, 404, { error: 'Not found' })
  }
}

function redirect(res: ServerResponse, location: string) {
  res.writeHead(302, { location, 'cache-control': 'no-store' })
  res.end()
}

function page(res: ServerResponse, status: number, title: string, text: string) {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title>
<body style="font:16px -apple-system,sans-serif;max-width:560px;margin:60px auto;padding:0 16px"><h2>${esc(title)}</h2><p>${esc(text)}</p>
<p><a href="http://127.0.0.1:${config.port}/">Back to Tubedash</a></p></body>`)
}

// Connecting YouTube. Google only returns the sign-in to 127.0.0.1, so it has to start there too
async function oauthRoute(req: IncomingMessage, url: URL, res: ServerResponse) {
  const local = /^127\.0\.0\.1(:\d+)?$/.test(req.headers.host ?? '')
  try {
    if (url.pathname === '/oauth/start') {
      if (!local) return page(res, 400, 'Connect from 127.0.0.1', `Google can only send the sign-in back to 127.0.0.1. Open http://127.0.0.1:${config.port} on your computer and click Connect YouTube there. If Tubedash runs on a server, run the reconnect command from the README first.`)
      return redirect(res, await startSignIn())
    }
    await finishSignIn(url.searchParams)
    return redirect(res, '/?youtube=connected')
  } catch (err: any) {
    console.error('YouTube sign-in failed:', err?.message ?? err)
    return page(res, 400, 'YouTube wasn’t connected', err?.message ?? String(err))
  }
}

const server = createServer(async (req, res) => {
  if (!hostAllowed(req)) return send(res, 421, { error: `Host ${req.headers.host} not allowed` })
  const url = new URL(req.url ?? '/', `http://${req.headers.host}`)

  const originOk = (origin: string) => hostOk(URL.canParse(origin) ? new URL(origin).host : '')
  if (await loginRoute(req, url, res, originOk)) return
  if (!signedIn(req)) {
    if (url.pathname.startsWith('/api/')) return send(res, 401, { error: 'Sign in to Tubedash first.', signIn: true })
    res.writeHead(302, { location: `/login?next=${encodeURIComponent(url.pathname + url.search)}`, 'cache-control': 'no-store' })
    return res.end()
  }

  if (url.pathname === '/oauth/start' || url.pathname === '/oauth/callback') return oauthRoute(req, url, res)
  if (!url.pathname.startsWith('/api/')) return serveStatic(url.pathname, res)

  try {
    let body
    if (req.method === 'POST') {
      const origin = req.headers.origin
      if (origin && !originOk(origin)) throw new HttpError(403, 'Cross-site request blocked')
      // Other websites can't send JSON here without a CORS preflight, which this server never answers
      if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'JSON only')
      body = await readBody(req)
      if (url.pathname === '/api/logout') {
        signOut(req, res)
        return send(res, 200, { ok: true })
      }
    }
    send(res, 200, await handleApi(req.method ?? 'GET', url, body))
  } catch (err: any) {
    const status = err instanceof HttpError ? err.status : 500
    if (status >= 500) console.error(err)
    send(res, status, { error: err?.message ?? String(err) })
  }
})

server.listen(config.port, config.host, () => {
  console.log(`\nTubedash is running at http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`)
  console.log(config.summarizer === 'off' ? 'Summaries: off\n'
    : config.geminiApiKey && !config.claudeFallback ? `Summaries: Gemini (${config.geminiModel}) from the video only (CLAUDE_FALLBACK=off)\n`
    : !config.claudeFallback ? 'Summaries: none. CLAUDE_FALLBACK=off needs GEMINI_API_KEY in .env.\n'
    : config.geminiApiKey ? `Summaries: Gemini (${config.geminiModel}) from the video, Claude (${config.claudeModel}) from the description as a fallback\n`
    : `Summaries: Claude (${config.claudeModel}) from the description. Add GEMINI_API_KEY to .env for summaries of the video itself.\n`)
  startPolling()
  startSummarizer()
})

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close()
    process.exit(0)
  })
}
