// Shares a video to one of your Bluesky accounts, only when you press Post, through Bluesky's official API
// (AT Protocol).
//
// Signs in with an app password per account from .env (Bluesky → Settings → Privacy and security → App passwords),
// never a main password. Sessions are kept in memory only: Bluesky limits sign-ins (30 per 5 minutes, 300 a day), so
// each account's session is reused and refreshed rather than signing in for every post.

import { db, kvGet, kvSet } from './db.ts'
import { config } from './config.ts'

// Bluesky's limits for a post's text, and for a link card's picture
export const MAX_GRAPHEMES = 300
const MAX_TEXT_BYTES = 3000
const MAX_THUMB_BYTES = 1_000_000

export class BlueskyError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
export const graphemeCount = (s: string) => [...graphemes.segment(s)].length

// ---------- accounts, and their problems shown in the sidebar ----------

type Account = (typeof config.blueskyAccounts)[number]
const norm = (h: unknown) => String(h ?? '').trim().replace(/^@/, '').toLowerCase()

// The account to post as; without a choice, the first one in .env
function account(handle: unknown): Account {
  const accounts = config.blueskyAccounts
  if (!accounts.length) throw new BlueskyError(400, 'Add BLUESKY_HANDLE and BLUESKY_APP_PASSWORD to .env first (see the README).')
  if (!norm(handle)) return accounts[0]
  const a = accounts.find((x) => x.handle === norm(handle))
  if (!a) throw new BlueskyError(400, `@${norm(handle)} isn’t one of the Bluesky accounts in .env.`)
  return a
}

const setProblem = (a: Account, msg: string | null) => kvSet(`bsky_problem:${a.handle}`, msg ?? '')
const problem = (a: Account) => kvGet(`bsky_problem:${a.handle}`) || null

// ---------- sessions, one per account ----------

type Session = { accessJwt: string; refreshJwt: string; did: string; pds: string }
const sessions = new Map<string, Session>()

async function xrpc(base: string, nsid: string, init: { method?: 'GET' | 'POST'; token?: string; json?: unknown; bytes?: Uint8Array; type?: string } = {}) {
  const url = new URL(`/xrpc/${nsid}`, base)
  const headers: Record<string, string> = {}
  if (init.token) headers.authorization = `Bearer ${init.token}`
  let body: BodyInit | undefined
  if (init.json !== undefined) (headers['content-type'] = 'application/json'), (body = JSON.stringify(init.json))
  else if (init.bytes) (headers['content-type'] = init.type ?? 'application/octet-stream'), (body = init.bytes)
  let res: Response
  try {
    res = await fetch(url, { method: init.method ?? (body ? 'POST' : 'GET'), headers, body, signal: AbortSignal.timeout(30_000) })
  } catch (err: any) {
    throw new BlueskyError(502, `Couldn’t reach Bluesky: ${err?.cause?.message ?? err?.message ?? err}`)
  }
  const data: any = await res.json().catch(() => ({}))
  if (!res.ok) return { ok: false as const, status: res.status, error: String(data?.error ?? ''), message: String(data?.message ?? `HTTP ${res.status}`) }
  return { ok: true as const, data }
}

function explain(r: { status: number; error: string; message: string }): BlueskyError {
  if (r.status === 429 || r.error === 'RateLimitExceeded') return new BlueskyError(429, 'Bluesky is limiting requests right now. Try again in a few minutes.')
  return new BlueskyError(r.status >= 400 && r.status < 600 ? r.status : 502, `Bluesky: ${r.message}`)
}

// The account's own server (PDS), from its DID document; bsky.social forwards requests there for Bluesky-hosted accounts
const pdsFrom = (didDoc: any) => didDoc?.service?.find((s: any) => s?.id === '#atproto_pds' || s?.id?.endsWith('#atproto_pds'))?.serviceEndpoint

async function signIn(a: Account): Promise<Session> {
  const r = await xrpc(a.service, 'com.atproto.server.createSession', { json: { identifier: a.handle, password: a.appPassword } })
  if (!r.ok) {
    if (r.status === 401 || r.error === 'AuthenticationRequired') {
      setProblem(a, 'Bluesky refused the handle or app password in .env. Check them, or make a new app password.')
      throw new BlueskyError(401, `Bluesky refused the handle or app password for @${a.handle} in .env.`)
    }
    if (r.error === 'AccountTakedown' || r.error === 'AccountDeactivated') setProblem(a, `Bluesky says: ${r.message}`)
    throw explain(r)
  }
  const d = r.data
  setProblem(a, null)
  const s = { accessJwt: d.accessJwt, refreshJwt: d.refreshJwt, did: d.did, pds: pdsFrom(d.didDoc) || a.service }
  sessions.set(a.handle, s)
  return s
}

async function refresh(a: Account, s: Session): Promise<Session> {
  const r = await xrpc(s.pds, 'com.atproto.server.refreshSession', { method: 'POST', token: s.refreshJwt })
  if (!r.ok) return signIn(a)
  const next = { ...s, accessJwt: r.data.accessJwt, refreshJwt: r.data.refreshJwt }
  sessions.set(a.handle, next)
  return next
}

const sessionFor = async (a: Account) => sessions.get(a.handle) ?? (await signIn(a))

// A signed-in call to the account's PDS. An expired access token is refreshed once and the call retried.
async function call(a: Account, nsid: string, init: Parameters<typeof xrpc>[2] = {}) {
  let s = await sessionFor(a)
  let r = await xrpc(s.pds, nsid, { ...init, token: s.accessJwt })
  if (!r.ok && (r.error === 'ExpiredToken' || r.error === 'InvalidToken' || r.status === 401)) {
    s = await refresh(a, s)
    r = await xrpc(s.pds, nsid, { ...init, token: s.accessJwt })
  }
  if (!r.ok) throw explain(r)
  return r.data
}

// ---------- the post ----------

const enc = new TextEncoder()

// Links and #hashtags in the text, as Bluesky's byte-range "facets", so they're clickable
export function facets(text: string) {
  const out: any[] = []
  const byteIndex = (i: number) => enc.encode(text.slice(0, i)).length
  const add = (start: number, end: number, feature: any) => out.push({ index: { byteStart: byteIndex(start), byteEnd: byteIndex(end) }, features: [feature] })
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]']/g)) {
    add(m.index!, m.index! + m[0].length, { $type: 'app.bsky.richtext.facet#link', uri: m[0] })
  }
  for (const m of text.matchAll(/(^|\s)#([^\s#.,;:!?()[\]'"]*[^\d\s#.,;:!?()[\]'"][^\s#.,;:!?()[\]'"]*)/gu)) {
    if (m[2].length > 64) continue
    const start = m.index! + m[1].length
    add(start, start + 1 + m[2].length, { $type: 'app.bsky.richtext.facet#tag', tag: m[2] })
  }
  return out
}

const videoLink = (v: { id: string; is_short: number }) => (v.is_short ? `https://www.youtube.com/shorts/${v.id}` : `https://www.youtube.com/watch?v=${v.id}`)
const trimTo = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)

// The video's thumbnail for the link card: the 16:9 one if it exists, else the small one. A missing picture
// doesn't stop the post.
async function thumbnail(id: string) {
  for (const name of ['maxresdefault', 'mqdefault']) {
    try {
      const res = await fetch(`https://i.ytimg.com/vi/${encodeURIComponent(id)}/${name}.jpg`, { signal: AbortSignal.timeout(15_000) })
      if (!res.ok) continue
      const bytes = new Uint8Array(await res.arrayBuffer())
      if (bytes.length && bytes.length <= MAX_THUMB_BYTES) return bytes
    } catch {}
  }
  return null
}

// The link card's text: Tubedash's summary, never the creator's description. Without a summary, just the channel.
export const cardText = (v: { summary: string | null; channel: string }) =>
  trimTo(v.summary?.split('\n').map((l) => l.trim()).filter(Boolean).join(' ') || `${v.channel} on YouTube`, 300)

const rkeyOf = (uri: string) => uri.split('/').pop()!
export const postUrl = (uri: string) => {
  const [, , did, , rkey] = uri.split('/')
  return `https://bsky.app/profile/${did}/post/${rkey}`
}

export async function postVideo(videoId: string, rawText: unknown, handle?: unknown) {
  const a = account(handle)
  const text = String(rawText ?? '').replace(/\r\n?/g, '\n').trim()
  const v = db.prepare(`SELECT v.id, v.title, v.summary, v.is_short, c.title AS channel FROM videos v JOIN channels c ON c.id = v.channel_id WHERE v.id = ?`).get(videoId) as any
  if (!v) throw new BlueskyError(404, 'Video not found')
  if (db.prepare('SELECT 1 FROM bsky_posts WHERE video_id = ? AND account = ?').get(v.id, a.handle)) {
    throw new BlueskyError(409, `This video is already on @${a.handle}. Delete that post first to post it again.`)
  }
  const n = graphemeCount(text)
  if (n > MAX_GRAPHEMES || enc.encode(text).length > MAX_TEXT_BYTES) throw new BlueskyError(400, `The text is ${n} characters; Bluesky allows ${MAX_GRAPHEMES}.`)

  const external: any = { uri: videoLink(v), title: trimTo(v.title, 300), description: cardText(v) }
  const thumb = await thumbnail(v.id)
  if (thumb) {
    try {
      external.thumb = (await call(a, 'com.atproto.repo.uploadBlob', { bytes: thumb, type: 'image/jpeg' })).blob
    } catch (err) {
      // Post without the picture rather than not at all, unless it's a sign-in problem
      if (err instanceof BlueskyError && err.status === 401) throw err
    }
  }
  const record: any = { $type: 'app.bsky.feed.post', text, createdAt: new Date().toISOString(), embed: { $type: 'app.bsky.embed.external', external } }
  const f = facets(text)
  if (f.length) record.facets = f
  // The post goes in the account's repository, named by its DID, which signing in tells us
  const { did } = await sessionFor(a)
  const data = await call(a, 'com.atproto.repo.createRecord', { json: { repo: did, collection: 'app.bsky.feed.post', record } })
  db.prepare('INSERT INTO bsky_posts (video_id, account, uri, posted_ms) VALUES (?, ?, ?, ?)').run(v.id, a.handle, data.uri, Date.now())
  return { account: a.handle, uri: data.uri as string, url: postUrl(data.uri) }
}

export async function deletePost(videoId: string, handle?: unknown) {
  if (!db.prepare('SELECT 1 FROM videos WHERE id = ?').get(videoId)) throw new BlueskyError(404, 'Video not found')
  const row = (norm(handle)
    ? db.prepare('SELECT account, uri FROM bsky_posts WHERE video_id = ? AND account = ?').get(videoId, norm(handle))
    : db.prepare('SELECT account, uri FROM bsky_posts WHERE video_id = ? ORDER BY posted_ms LIMIT 1').get(videoId)) as { account: string; uri: string } | undefined
  if (!row) return
  // Deleting needs the account that made the post. If it's gone from .env, say so rather than forget a live post.
  const a = config.blueskyAccounts.find((x) => x.handle === row.account)
  if (!a) throw new BlueskyError(400, `@${row.account} isn’t in .env anymore, so Tubedash can’t delete its post. Delete it in Bluesky.`)
  const [, , did] = row.uri.split('/')
  await call(a, 'com.atproto.repo.deleteRecord', { json: { repo: did, collection: 'app.bsky.feed.post', rkey: rkeyOf(row.uri) } })
  db.prepare('DELETE FROM bsky_posts WHERE video_id = ? AND account = ?').run(videoId, row.account)
}

// Each video's posts, oldest first, for the cards
export function postsFor(videoIds: string[]) {
  const out = new Map<string, { account: string; url: string }[]>()
  if (!videoIds.length) return out
  const rows = db.prepare(`SELECT video_id, account, uri FROM bsky_posts WHERE video_id IN (${videoIds.map(() => '?').join(',')}) ORDER BY posted_ms`).all(...videoIds) as any[]
  for (const r of rows) {
    if (!out.has(r.video_id)) out.set(r.video_id, [])
    out.get(r.video_id)!.push({ account: r.account, url: postUrl(r.uri) })
  }
  return out
}

export function blueskyState() {
  return {
    configured: config.blueskyAccounts.length > 0,
    accounts: config.blueskyAccounts.map((a) => ({ handle: a.handle, problem: problem(a) })),
    maxGraphemes: MAX_GRAPHEMES,
  }
}
