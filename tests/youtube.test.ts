// Saving to YouTube against a simulated Google: sign-in, the TubeDash playlist, save, unsave and sync
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { useTestEnv, fakeGoogle, json } from './helpers.ts'

useTestEnv({ GOOGLE_CLIENT_ID: 'cid.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'secret' })
const g = {
  playlists: [
    { id: 'PLother', snippet: { title: 'Music' }, contentDetails: { itemCount: 3 } },
    { id: 'PLtube', snippet: { title: 'TubeDash' }, contentDetails: { itemCount: 1 } },
  ],
  items: new Map([['ITEMpre', 'vidPre']]), // playlist item id -> video id; one video is already in the playlist
  quota: false,
  revoked: false,
  calls: [] as string[],
  n: 0,
}
const notFound = (reason: string) => json(404, { error: { code: 404, message: 'not found', errors: [{ reason }] } })
fakeGoogle((url, method, body, headers) => {
  g.calls.push(`${method} ${url.pathname}`)
  if (url.pathname === '/token') {
    const p = new URLSearchParams(body)
    if (p.get('grant_type') === 'refresh_token' && g.revoked) return json(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' })
    if (p.get('grant_type') === 'authorization_code' && !p.get('code_verifier')) return json(400, { error: 'invalid_request' })
    return json(200, { access_token: 'at' + ++g.n, refresh_token: p.get('grant_type') === 'authorization_code' ? 'rt' : undefined, expires_in: 3600, token_type: 'Bearer' })
  }
  if (url.pathname === '/revoke') return json(200, {})
  if (g.revoked || !/^Bearer at\d+/.test(headers.get('authorization') ?? '')) return json(401, { error: { code: 401, message: 'auth', errors: [{ reason: 'authError' }] } })
  if (g.quota && method !== 'GET') return json(403, { error: { code: 403, message: 'quota', errors: [{ reason: 'quotaExceeded' }] } })
  const path = url.pathname.replace('/youtube/v3/', '')
  if (path === 'channels') return json(200, { items: [{ snippet: { title: 'Test Owner' } }] })
  if (path === 'playlists') return json(200, { items: g.playlists })
  if (path === 'playlistItems' && method === 'GET') {
    if (!g.playlists.some((p) => p.id === url.searchParams.get('playlistId'))) return notFound('playlistNotFound')
    return json(200, { items: [...g.items].map(([id, videoId]) => ({ id, contentDetails: { videoId } })) })
  }
  if (path === 'playlistItems' && method === 'POST') {
    const s = JSON.parse(body).snippet
    if (!g.playlists.some((p) => p.id === s.playlistId)) return notFound('playlistNotFound')
    const id = 'ITEM' + ++g.n
    g.items.set(id, s.resourceId.videoId)
    return json(200, { id })
  }
  if (path === 'playlistItems' && method === 'DELETE') {
    return g.items.delete(url.searchParams.get('id')!) ? new Response(null, { status: 204 }) : notFound('playlistItemNotFound')
  }
  return json(404, { error: { code: 404, message: 'unknown ' + path } })
})

const { db } = await import('../src/db.ts')
const yt = await import('../src/youtube.ts')
const { handleApi } = await import('../src/api.ts')

db.prepare("INSERT INTO channels (id, title, added_ms) VALUES ('UCx', 'Test', 0)").run()
for (const id of ['vidA', 'vidB', 'vidPre']) db.prepare(`INSERT INTO videos (id, channel_id, title, published_ms, first_seen_ms, summary_status) VALUES (?, 'UCx', ?, 0, 0, 'manual')`).run(id, id)
const saved = () => (db.prepare('SELECT id FROM videos WHERE saved_item_id IS NOT NULL ORDER BY id').all() as { id: string }[]).map((r) => r.id)
const inPlaylist = (videoId: string) => [...g.items.values()].filter((v) => v === videoId).length
const post = async (path: string, body: unknown): Promise<any> => {
  try {
    return await handleApi('POST', new URL('http://127.0.0.1' + path), body)
  } catch (err: any) {
    return { error: err.message, status: err.status }
  }
}
async function connect() {
  const url = new URL(await yt.startSignIn())
  await yt.finishSignIn(new URLSearchParams({ code: 'code', state: url.searchParams.get('state')! }))
  return url
}

test('saving before connecting is refused with a clear message', async () => {
  const r = await post('/api/videos/save', { id: 'vidA' })
  assert.equal(r.status, 401)
  assert.match(r.error, /Connect YouTube first/)
})

test('sign-in asks for lasting access with PKCE, and rejects a forged state', async () => {
  const url = new URL(await yt.startSignIn())
  assert.equal(url.searchParams.get('access_type'), 'offline')
  assert.equal(url.searchParams.get('prompt'), 'consent')
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(url.searchParams.get('scope'), 'https://www.googleapis.com/auth/youtube')
  assert.equal(url.searchParams.get('redirect_uri'), 'http://127.0.0.1:4749/oauth/callback')
  await assert.rejects(yt.finishSignIn(new URLSearchParams({ code: 'c', state: 'forged' })), /expired/)
})

test('connecting finds the TubeDash playlist and marks videos already in it', async () => {
  await connect()
  const s = yt.youtubeState()
  assert.equal(s.connected, true)
  assert.equal(s.channel, 'Test Owner')
  assert.equal(s.playlist?.title, 'TubeDash')
  assert.deepEqual(saved(), ['vidPre'])
})

test('save adds once, unsave removes, and the Saved filter lists them', async () => {
  await post('/api/videos/save', { id: 'vidA' })
  await post('/api/videos/save', { id: 'vidA' })
  assert.equal(inPlaylist('vidA'), 1, 'no duplicates')
  assert.deepEqual(saved(), ['vidA', 'vidPre'])
  const list: any = await handleApi('GET', new URL('http://127.0.0.1/api/videos?saved=1&days=0'), undefined)
  assert.deepEqual(list.videos.map((v: any) => v.id).sort(), ['vidA', 'vidPre'])
  await post('/api/videos/save', { id: 'vidA', saved: false })
  assert.equal(inPlaylist('vidA'), 0)
  assert.deepEqual(saved(), ['vidPre'])
})

test('sync picks up changes made in the YouTube app', async () => {
  g.items.delete('ITEMpre')
  g.items.set('ITEMx', 'vidB')
  await yt.syncSaved()
  assert.deepEqual(saved(), ['vidB'])
  assert.equal(yt.youtubeState().playlist?.count, 1)
})

test('unsaving something already removed in YouTube succeeds without changing the count', async () => {
  db.prepare("UPDATE videos SET saved_item_id = 'ITEMgone' WHERE id = 'vidA'").run()
  const r = await post('/api/videos/save', { id: 'vidA', saved: false })
  assert.equal(r.ok, true)
  assert.deepEqual(saved(), ['vidB'])
  assert.equal(yt.youtubeState().playlist?.count, 1)
})

test('the daily quota gives a clear message and saves nothing', async () => {
  g.quota = true
  const r = await post('/api/videos/save', { id: 'vidA' })
  g.quota = false
  assert.equal(r.status, 429)
  assert.match(r.error, /daily limit/)
  assert.deepEqual(saved(), ['vidB'])
})

test('a deleted playlist is reported, never recreated, and found again after renaming', async () => {
  g.playlists = g.playlists.filter((p) => p.id !== 'PLtube')
  const r = await post('/api/videos/save', { id: 'vidA' })
  assert.equal(r.status, 404)
  assert.match(yt.youtubeState().problem ?? '', /Can’t find the playlist/)
  assert.ok(!g.calls.some((c) => c === 'POST /youtube/v3/playlists'), 'never creates a playlist')
  g.playlists.push({ id: 'PLnew', snippet: { title: 'tubedash ' }, contentDetails: { itemCount: 0 } })
  await post('/api/youtube/refresh', {})
  assert.equal(yt.youtubeState().playlist?.title, 'tubedash ')
  assert.equal(yt.youtubeState().problem, null)
})

test('revoked access switches to Reconnect; reconnecting and disconnecting work', async () => {
  g.revoked = true
  const r = await post('/api/videos/save', { id: 'vidA' })
  g.revoked = false
  assert.equal(r.status, 401)
  assert.equal(yt.youtubeState().connected, false)
  assert.match(yt.youtubeState().problem ?? '', /revoked or expired/)
  await connect()
  assert.equal(yt.youtubeState().problem, null)
  g.calls.length = 0
  await post('/api/youtube/disconnect', {})
  assert.ok(g.calls.includes('POST /revoke'), 'revokes at Google')
  assert.equal(yt.youtubeState().connected, false)
  assert.deepEqual(saved(), [])
})
