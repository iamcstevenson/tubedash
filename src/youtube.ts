// Saves videos to one of your YouTube playlists through the official YouTube Data API.
//
// You sign in once (OAuth, from this Mac), and the long-lived token is kept in the local database.
// Quota: the free 10,000 units a day cover about 200 saves or unsaves (50 units each); reading
// the playlist costs 1 unit per 50 videos, so the 15-minute sync uses about 100 units a day.

import { randomBytes } from 'node:crypto'
import { OAuth2Client, CodeChallengeMethod } from 'google-auth-library'
import { db, kvGet, kvSet } from './db.ts'
import { config } from './config.ts'

const SCOPE = 'https://www.googleapis.com/auth/youtube'
const API = 'https://www.googleapis.com/youtube/v3'

export class YouTubeError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export const youtubeConfigured = () => !!(config.googleClientId && config.googleClientSecret)
// Google only sends the sign-in back to this computer, so connecting has to happen on the Mac itself
export const redirectUri = () => `http://127.0.0.1:${config.port}/oauth/callback`

let oauth: OAuth2Client | null = null
function client() {
  if (!oauth) {
    oauth = new OAuth2Client({
      clientId: config.googleClientId,
      clientSecret: config.googleClientSecret,
      redirectUri: redirectUri(),
      // Node's built-in fetch, the same as the rest of Tubedash
      transporterOptions: { fetchImplementation: (...args: Parameters<typeof fetch>) => globalThis.fetch(...args) } as any,
    })
    const refresh = kvGet('yt_refresh_token')
    if (refresh) oauth.setCredentials({ refresh_token: refresh })
    // Google can issue a new refresh token; keep whichever is newest
    oauth.on('tokens', (t) => t.refresh_token && kvSet('yt_refresh_token', t.refresh_token))
  }
  return oauth
}

// ---------- problems shown in the sidebar ----------

const setProblem = (msg: string | null) => kvSet('yt_problem', msg ?? '')
const problem = () => kvGet('yt_problem') || null

// Turns a Google error into a message, and remembers the ones that need you to do something
function explain(err: any): YouTubeError {
  const status: number = err?.response?.status ?? err?.status ?? 0
  const data = err?.response?.data
  const reason: string = data?.error?.errors?.[0]?.reason ?? (typeof data?.error === 'string' ? data.error : '') ?? ''
  const msg: string = data?.error?.message ?? data?.error_description ?? err?.message ?? String(err)
  if (reason === 'invalid_grant' || status === 401 || /invalid_grant|unauthorized_client/i.test(msg)) {
    setProblem('YouTube access was revoked or expired. Connect again.')
    kvSet('yt_refresh_token', '')
    oauth = null
    return new YouTubeError(401, 'YouTube isn’t connected anymore. Use Reconnect YouTube in the sidebar.')
  }
  if (/quotaExceeded|dailyLimitExceeded|rateLimitExceeded/.test(reason)) {
    return new YouTubeError(429, 'YouTube’s daily limit for saving is used up. It resets at midnight Pacific time.')
  }
  if (reason === 'playlistNotFound') {
    setProblem(`Can’t find the playlist “${config.youtubePlaylist}” anymore. Was it deleted or renamed?`)
    kvSet('yt_playlist_id', '')
    return new YouTubeError(404, `Can’t find the playlist “${config.youtubePlaylist}”.`)
  }
  if (status === 403 && /accessNotConfigured|SERVICE_DISABLED/i.test(`${reason} ${msg}`)) {
    setProblem('The YouTube Data API isn’t turned on in your Google Cloud project.')
  }
  return new YouTubeError(status >= 400 && status < 600 ? status : 502, `YouTube: ${msg}`)
}

async function yt<T = any>(method: 'GET' | 'POST' | 'DELETE', path: string, params: Record<string, string>, data?: unknown): Promise<T> {
  if (!kvGet('yt_refresh_token')) throw new YouTubeError(401, 'Connect YouTube first (in the sidebar).')
  try {
    const res = await client().request<T>({ url: `${API}/${path}`, method, params, data, timeout: 30_000 })
    return res.data
  } catch (err) {
    throw explain(err)
  }
}

// ---------- connecting ----------

// state -> PKCE verifier for sign-ins in progress
const pending = new Map<string, { verifier: string; expires: number }>()

export async function startSignIn() {
  if (!youtubeConfigured()) throw new YouTubeError(400, 'Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env first (see the README).')
  for (const [k, v] of pending) if (v.expires < Date.now()) pending.delete(k)
  const state = randomBytes(16).toString('hex')
  const { codeVerifier, codeChallenge } = await client().generateCodeVerifierAsync()
  pending.set(state, { verifier: codeVerifier, expires: Date.now() + 10 * 60_000 })
  return client().generateAuthUrl({
    access_type: 'offline',
    // Always ask, so Google returns a long-lived refresh token even if you connected before
    prompt: 'consent',
    scope: [SCOPE],
    state,
    code_challenge: codeChallenge,
    code_challenge_method: CodeChallengeMethod.S256,
  })
}

export async function finishSignIn(params: URLSearchParams) {
  const state = params.get('state') ?? ''
  const entry = pending.get(state)
  pending.delete(state)
  if (params.get('error')) throw new YouTubeError(400, `Google said: ${params.get('error')}`)
  if (!entry || entry.expires < Date.now()) throw new YouTubeError(400, 'That sign-in link expired. Try Connect YouTube again.')
  const code = params.get('code')
  if (!code) throw new YouTubeError(400, 'Google didn’t send a sign-in code.')
  let tokens
  try {
    ;({ tokens } = await client().getToken({ code, codeVerifier: entry.verifier, redirect_uri: redirectUri() }))
  } catch (err) {
    throw explain(err)
  }
  if (!tokens.refresh_token) {
    throw new YouTubeError(400, 'Google didn’t grant lasting access. Remove Tubedash at myaccount.google.com/permissions, then connect again.')
  }
  kvSet('yt_refresh_token', tokens.refresh_token)
  client().setCredentials(tokens)
  setProblem(null)
  const me = await yt('GET', 'channels', { part: 'snippet', mine: 'true' })
  kvSet('yt_channel', me?.items?.[0]?.snippet?.title ?? '')
  await findPlaylist()
  await syncSaved().catch(() => {})
}

export async function disconnect() {
  const token = kvGet('yt_refresh_token')
  if (token) await client().revokeToken(token).catch(() => {})
  for (const k of ['yt_refresh_token', 'yt_channel', 'yt_playlist_id', 'yt_playlist_title', 'yt_playlist_count']) kvSet(k, '')
  setProblem(null)
  oauth = null
  db.prepare('UPDATE videos SET saved_item_id = NULL, saved_ms = NULL').run()
}

// ---------- the playlist ----------

// Finds your playlist by name. Tubedash never creates one.
export async function findPlaylist(): Promise<string | null> {
  const want = config.youtubePlaylist
  const found: { id: string; title: string; count: number }[] = []
  let pageToken = ''
  do {
    const page = await yt('GET', 'playlists', { part: 'snippet,contentDetails', mine: 'true', maxResults: '50', ...(pageToken ? { pageToken } : {}) })
    for (const p of page.items ?? []) found.push({ id: p.id, title: p.snippet?.title ?? '', count: p.contentDetails?.itemCount ?? 0 })
    pageToken = page.nextPageToken ?? ''
  } while (pageToken)
  let matches = found.filter((p) => p.title === want)
  if (!matches.length) matches = found.filter((p) => p.title.trim().toLowerCase() === want.toLowerCase())
  if (!matches.length) {
    kvSet('yt_playlist_id', '')
    setProblem(`Can’t find a playlist named “${want}” on your YouTube channel. Create it in YouTube, or set YOUTUBE_PLAYLIST in .env.`)
    return null
  }
  const p = matches[0]
  kvSet('yt_playlist_id', p.id)
  kvSet('yt_playlist_title', p.title)
  kvSet('yt_playlist_count', String(p.count))
  setProblem(matches.length > 1 ? `You have ${matches.length} playlists named “${want}”; saving to the first one.` : null)
  return p.id
}

async function playlistId() {
  const id = kvGet('yt_playlist_id') || (await findPlaylist())
  if (!id) throw new YouTubeError(404, problem() ?? `Can’t find the playlist “${config.youtubePlaylist}”.`)
  return id
}

export async function save(videoId: string) {
  const row = db.prepare('SELECT saved_item_id FROM videos WHERE id = ?').get(videoId) as { saved_item_id: string | null } | undefined
  if (!row) throw new YouTubeError(404, 'Video not found')
  if (row.saved_item_id) return
  const item = await yt('POST', 'playlistItems', { part: 'snippet' }, {
    snippet: { playlistId: await playlistId(), resourceId: { kind: 'youtube#video', videoId } },
  })
  db.prepare('UPDATE videos SET saved_item_id = ?, saved_ms = ? WHERE id = ?').run(item.id, Date.now(), videoId)
  kvSet('yt_playlist_count', String(Number(kvGet('yt_playlist_count') ?? 0) + 1))
}

export async function unsave(videoId: string) {
  const row = db.prepare('SELECT saved_item_id FROM videos WHERE id = ?').get(videoId) as { saved_item_id: string | null } | undefined
  if (!row?.saved_item_id) return
  let removed = true
  try {
    await yt('DELETE', 'playlistItems', { id: row.saved_item_id })
  } catch (err) {
    // Already gone from the playlist (removed in the YouTube app): nothing left to do
    if (!(err instanceof YouTubeError && err.status === 404)) throw err
    removed = false
  }
  db.prepare('UPDATE videos SET saved_item_id = NULL, saved_ms = NULL WHERE id = ?').run(videoId)
  if (removed) kvSet('yt_playlist_count', String(Math.max(0, Number(kvGet('yt_playlist_count') ?? 1) - 1)))
}

// Reads the playlist and updates which videos show as saved, so changes made in the YouTube app show up here
export async function syncSaved() {
  if (!kvGet('yt_refresh_token') || !youtubeConfigured()) return
  const id = await playlistId()
  const items = new Map<string, string>()
  let pageToken = ''
  do {
    const page = await yt('GET', 'playlistItems', { part: 'contentDetails', playlistId: id, maxResults: '50', ...(pageToken ? { pageToken } : {}) })
    for (const it of page.items ?? []) if (it.contentDetails?.videoId) items.set(it.contentDetails.videoId, it.id)
    pageToken = page.nextPageToken ?? ''
  } while (pageToken)
  const now = Date.now()
  const update = db.prepare('UPDATE videos SET saved_item_id = ?, saved_ms = COALESCE(saved_ms, ?) WHERE id = ?')
  for (const [videoId, itemId] of items) update.run(itemId, now, videoId)
  const saved = db.prepare('SELECT id FROM videos WHERE saved_item_id IS NOT NULL').all() as { id: string }[]
  const clear = db.prepare('UPDATE videos SET saved_item_id = NULL, saved_ms = NULL WHERE id = ?')
  for (const v of saved) if (!items.has(v.id)) clear.run(v.id)
  kvSet('yt_playlist_count', String(items.size))
  kvSet('yt_synced_ms', String(now))
}

export function youtubeState() {
  const connected = !!kvGet('yt_refresh_token')
  return {
    configured: youtubeConfigured(),
    connected,
    channel: kvGet('yt_channel') || null,
    playlist: connected && kvGet('yt_playlist_id') ? { title: kvGet('yt_playlist_title'), count: Number(kvGet('yt_playlist_count') ?? 0) } : null,
    problem: problem(),
    // Google only returns the sign-in to 127.0.0.1 on this port
    signinPort: config.port,
  }
}
