// Optional password for the dashboard (TUBEDASH_PASSWORD in .env).
//
// Without one, Tubedash relies on only being reachable from your own devices (127.0.0.1 or your tailnet). With one,
// every page and API call needs a signed-in browser (a 90-day session cookie) or, for scripts such as a companion
// app reading /api/sync/export, the password as a bearer token. Changing the password signs every device out.

import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { db, kvGet, kvSet } from './db.ts'
import { config } from './config.ts'

const COOKIE = 'td_session'
const SESSION_MS = 90 * 86_400_000
// Wrong passwords: after this many from one address in the window, refuse until the window passes
const MAX_FAILS = 8
const FAIL_WINDOW_MS = 15 * 60_000

export const authEnabled = () => !!config.password

const sha256 = (s: string) => createHash('sha256').update(s).digest()
const sessionKey = (token: string) => `session:${sha256(token).toString('hex')}`

// A changed password ends every session. Only a salted scrypt fingerprint of it is kept, to notice the change.
export function initAuth() {
  if (!authEnabled()) return
  const salt = kvGet('auth_salt') || randomBytes(16).toString('hex')
  const fp = scryptSync(config.password, salt, 32).toString('hex')
  if (kvGet('auth_fp') !== fp) {
    db.prepare("DELETE FROM kv WHERE key LIKE 'session:%'").run()
    kvSet('auth_salt', salt)
    kvSet('auth_fp', fp)
  }
}

export const passwordMatches = (input: unknown) =>
  typeof input === 'string' && input.length > 0 && timingSafeEqual(sha256(input), sha256(config.password))

function cookies(req: IncomingMessage) {
  const out = new Map<string, string>()
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=')
    if (i > 0) out.set(part.slice(0, i).trim(), decodeURIComponent(part.slice(i + 1).trim()))
  }
  return out
}

export function signedIn(req: IncomingMessage) {
  if (!authEnabled()) return true
  const bearer = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1]
  if (bearer && passwordMatches(bearer)) return true
  const token = cookies(req).get(COOKIE)
  if (!token) return false
  const expires = Number(kvGet(sessionKey(token)) ?? 0)
  return expires > Date.now()
}

// Secure cookies only over HTTPS (e.g. behind tailscale serve), or browsers would drop them on plain http://127.0.0.1
const secure = (req: IncomingMessage) => (req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '')

function startSession(req: IncomingMessage, res: ServerResponse) {
  const token = randomBytes(32).toString('base64url')
  kvSet(sessionKey(token), String(Date.now() + SESSION_MS))
  // Tidy away expired sessions now and then
  db.prepare("DELETE FROM kv WHERE key LIKE 'session:%' AND CAST(value AS INTEGER) < ?").run(Date.now())
  res.setHeader('set-cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MS / 1000}${secure(req)}`)
}

export function signOut(req: IncomingMessage, res: ServerResponse) {
  const token = cookies(req).get(COOKIE)
  if (token) db.prepare('DELETE FROM kv WHERE key = ?').run(sessionKey(token))
  res.setHeader('set-cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure(req)}`)
}

// ---------- wrong-password limit ----------

const fails = new Map<string, number[]>()
const clientOf = (req: IncomingMessage) => String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || req.socket.remoteAddress || '?'

function recentFails(who: string) {
  const now = Date.now()
  const list = (fails.get(who) ?? []).filter((t) => now - t < FAIL_WINDOW_MS)
  fails.set(who, list)
  return list
}

// ---------- the sign-in page ----------

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
// Only paths on this site, so the sign-in can't be used to send you elsewhere
const safeNext = (next: unknown) => (typeof next === 'string' && /^\/(?![/\\])/.test(next) ? next : '/')

function loginPage(res: ServerResponse, status: number, next: string, message = '') {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in · Tubedash</title>
<style>
  :root { color-scheme: light dark; --bg: #f4f5f7; --surface: #fff; --border: #dde0e6; --text: #17191d; --muted: #5f6672; --accent: #d93025; --danger: #c62828; }
  @media (prefers-color-scheme: dark) { :root { --bg: #0f1114; --surface: #181b20; --border: #2d323b; --text: #e8eaed; --muted: #9aa1ac; --accent: #ff5a4e; --danger: #ff6b6b; } }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--text); font: 16px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
  form { width: min(340px, calc(100vw - 32px)); background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 20px; display: flex; flex-direction: column; gap: 12px; }
  h1 { font-size: 20px; margin: 0; display: flex; align-items: center; gap: 8px; }
  h1::before { content: ""; width: 22px; height: 15px; border-radius: 4px; background: var(--accent); }
  input { font: inherit; color: inherit; background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; }
  button { font: inherit; font-weight: 600; background: var(--accent); color: #fff; border: 0; border-radius: 8px; padding: 9px; cursor: pointer; }
  .err { color: var(--danger); font-size: 14px; margin: 0; }
</style>
<form method="post" action="/login">
  <h1>Tubedash</h1>
  <label for="pw">Password</label>
  <input id="pw" name="password" type="password" autocomplete="current-password" autofocus required>
  <input type="hidden" name="next" value="${esc(next)}">
  ${message ? `<p class="err" role="alert">${esc(message)}</p>` : ''}
  <button type="submit">Sign in</button>
</form></html>`)
}

// Handles /login. Returns true when it answered the request.
export async function loginRoute(req: IncomingMessage, url: URL, res: ServerResponse, originOk: (origin: string) => boolean) {
  if (url.pathname !== '/login') return false
  if (!authEnabled()) {
    res.writeHead(302, { location: '/' }).end()
    return true
  }
  if (req.method !== 'POST') {
    loginPage(res, 200, safeNext(url.searchParams.get('next')))
    return true
  }
  const origin = req.headers.origin
  if (origin && origin !== 'null' && !originOk(origin)) {
    loginPage(res, 403, '/', 'That sign-in came from another site.')
    return true
  }
  let raw = ''
  for await (const c of req) {
    raw += c
    if (raw.length > 4096) break
  }
  const form = new URLSearchParams(raw)
  const next = safeNext(form.get('next'))
  const who = clientOf(req)
  const recent = recentFails(who)
  if (recent.length >= MAX_FAILS) {
    const mins = Math.ceil((FAIL_WINDOW_MS - (Date.now() - recent[0])) / 60_000)
    loginPage(res, 429, next, `Too many wrong passwords. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`)
    return true
  }
  if (!passwordMatches(form.get('password'))) {
    recent.push(Date.now())
    // A short pause makes guessing slower still
    await new Promise((r) => setTimeout(r, 500))
    loginPage(res, 401, next, 'That password isn’t right.')
    return true
  }
  fails.delete(who)
  startSession(req, res)
  res.writeHead(303, { location: next, 'cache-control': 'no-store' }).end()
  return true
}
