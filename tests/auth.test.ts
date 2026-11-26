// The optional password, against a real Tubedash server started on a spare local port with a throwaway database.
// Only 127.0.0.1 is contacted.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SERVER = fileURLToPath(new URL('../src/server.ts', import.meta.url))
const dbPath = join(mkdtempSync(join(tmpdir(), 'tubedash-auth-')), 'test.db')
const running: ChildProcess[] = []
after(() => running.forEach((p) => p.kill()))

function start(env: Record<string, string>) {
  const port = 41000 + Math.floor(Math.random() * 8000)
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(TUBEDASH_|BLUESKY_|GOOGLE_|GEMINI_|HOST$)/.test(k)))
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', SERVER], {
    env: { ...clean, PORT: String(port), DB_PATH: dbPath, SUMMARIZER: 'off', POLL_MINUTES: '100000', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  running.push(child)
  let output = ''
  child.stdout!.on('data', (d) => (output += d))
  child.stderr!.on('data', (d) => (output += d))
  const exited = new Promise<number | null>((r) => child.on('exit', (code) => r(code)))
  const base = `http://127.0.0.1:${port}`
  const ready = (async () => {
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null) return
      try {
        await fetch(base + '/login', { redirect: 'manual' })
        return
      } catch {
        await new Promise((r) => setTimeout(r, 100))
      }
    }
    throw new Error('Server didn’t start: ' + output)
  })()
  return { base, child, exited, ready, output: () => output }
}

const get = (url: string, headers: Record<string, string> = {}) => fetch(url, { redirect: 'manual', headers })
const login = (base: string, password: string, extra: Record<string, string> = {}, headers: Record<string, string> = {}) =>
  fetch(base + '/login', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams({ password, ...extra }),
  })
const cookieOf = (res: Response) => res.headers.get('set-cookie')?.split(';')[0] ?? ''

test('on a public address without a password it refuses to start', async () => {
  const s = start({ HOST: '0.0.0.0' })
  assert.equal(await s.exited, 1)
  assert.match(s.output(), /Set TUBEDASH_PASSWORD/)
})

test('without a password, nothing asks to sign in', async () => {
  const s = start({})
  await s.ready
  assert.equal((await get(s.base + '/api/status')).status, 200)
  const r = await get(s.base + '/login')
  assert.equal(r.status, 302)
  assert.equal(r.headers.get('location'), '/')
  s.child.kill()
})

test('with a password: sign in, use it, sign out', async () => {
  const s = start({ TUBEDASH_PASSWORD: 'correct horse' })
  await s.ready
  // Signed out: pages go to the sign-in page, API calls say so
  const page = await get(s.base + '/?x=1')
  assert.equal(page.status, 302)
  assert.equal(page.headers.get('location'), '/login?next=%2F%3Fx%3D1')
  const api = await get(s.base + '/api/status')
  assert.equal(api.status, 401)
  assert.equal((await api.json()).signIn, true)
  assert.equal((await get(s.base + '/oauth/start')).status, 302)
  assert.match(await (await get(s.base + '/login')).text(), /type="password"/)

  // Wrong password
  const wrong = await login(s.base, 'nope')
  assert.equal(wrong.status, 401)
  assert.match(await wrong.text(), /isn’t right/)
  assert.equal(wrong.headers.get('set-cookie'), null)

  // Right password: back to where you were going, with a session cookie
  const ok = await login(s.base, 'correct horse', { next: '/?x=1' })
  assert.equal(ok.status, 303)
  assert.equal(ok.headers.get('location'), '/?x=1')
  const setCookie = ok.headers.get('set-cookie')!
  assert.match(setCookie, /HttpOnly/)
  assert.match(setCookie, /SameSite=Lax/)
  assert.doesNotMatch(setCookie, /Secure/, 'not over plain http')
  const cookie = cookieOf(ok)
  const status = await get(s.base + '/api/status', { cookie })
  assert.equal(status.status, 200)
  assert.equal((await status.json()).auth, true)
  assert.equal((await get(s.base + '/', { cookie })).status, 200)

  // Behind HTTPS (tailscale serve) the cookie is Secure
  assert.match((await login(s.base, 'correct horse', {}, { 'x-forwarded-proto': 'https' })).headers.get('set-cookie')!, /Secure/)

  // Scripts can use the password as a bearer token
  assert.equal((await get(s.base + '/api/sync/export', { authorization: 'Bearer correct horse' })).status, 200)
  assert.equal((await get(s.base + '/api/sync/export', { authorization: 'Bearer wrong' })).status, 401)

  // Signing out ends that session
  const out = await fetch(s.base + '/api/logout', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}' })
  assert.equal(out.status, 200)
  assert.match(out.headers.get('set-cookie')!, /Max-Age=0/)
  assert.equal((await get(s.base + '/api/status', { cookie })).status, 401)
  s.child.kill()
})

test('sign-in only sends you to pages on this site, and refuses other sites’ forms', async () => {
  const s = start({ TUBEDASH_PASSWORD: 'pw' })
  await s.ready
  for (const next of ['//evil.example/', 'https://evil.example/', '/\\evil.example']) {
    const r = await login(s.base, 'pw', { next })
    assert.equal(r.headers.get('location'), '/', next)
  }
  const cross = await login(s.base, 'pw', {}, { origin: 'https://evil.example' })
  assert.equal(cross.status, 403)
  assert.equal(cross.headers.get('set-cookie'), null)
  s.child.kill()
})

test('too many wrong passwords from one address are refused for a while, even with the right one', async () => {
  const s = start({ TUBEDASH_PASSWORD: 'pw' })
  await s.ready
  const from = { 'x-forwarded-for': '203.0.113.9' }
  for (let i = 0; i < 8; i++) assert.equal((await login(s.base, 'guess' + i, {}, from)).status, 401)
  const blocked = await login(s.base, 'pw', {}, from)
  assert.equal(blocked.status, 429)
  assert.match(await blocked.text(), /Too many wrong passwords/)
  // Another address isn't affected
  assert.equal((await login(s.base, 'pw', {}, { 'x-forwarded-for': '198.51.100.7' })).status, 303)
  s.child.kill()
})

test('changing the password signs every device out', async () => {
  const a = start({ TUBEDASH_PASSWORD: 'first' })
  await a.ready
  const cookie = cookieOf(await login(a.base, 'first'))
  assert.equal((await get(a.base + '/api/status', { cookie })).status, 200)
  a.child.kill()
  await a.exited
  const b = start({ TUBEDASH_PASSWORD: 'second' })
  await b.ready
  assert.equal((await get(b.base + '/api/status', { cookie })).status, 401)
  b.child.kill()
})
