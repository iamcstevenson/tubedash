// Sharing to Bluesky against a simulated Bluesky and YouTube thumbnail server: two accounts, sign-in, the post and
// its link card, length limits, links and hashtags, expired sessions, and deleting
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { useTestEnv, fakeHosts, json } from './helpers.ts'

useTestEnv({
  BLUESKY_HANDLE: '@Me.bsky.social', BLUESKY_APP_PASSWORD: 'abcd-efgh-ijkl-mnop',
  BLUESKY_HANDLE_2: 'work.bsky.social', BLUESKY_APP_PASSWORD_2: 'wwww-xxxx-yyyy-zzzz',
  // An incomplete third account is ignored
  BLUESKY_HANDLE_3: 'nopassword.bsky.social',
})
const ACCOUNTS: Record<string, { did: string; password: string }> = {
  'me.bsky.social': { did: 'did:plc:me123', password: 'abcd-efgh-ijkl-mnop' },
  'work.bsky.social': { did: 'did:plc:work456', password: 'wwww-xxxx-yyyy-zzzz' },
}
const b = {
  sessions: [] as string[], // handles, in sign-in order
  refreshes: 0,
  tokens: new Map<string, string>(), // current access token -> did
  wrongPassword: false,
  expireNext: false,
  noThumb: false,
  records: new Map<string, { did: string; record: any }>(), // rkey -> post
  blobs: 0,
  n: 0,
  calls: [] as string[],
}
const err = (status: number, error: string, message = error) => json(status, { error, message })
const issue = (did: string) => {
  const t = 'at' + ++b.n
  for (const [k, v] of b.tokens) if (v === did) b.tokens.delete(k)
  b.tokens.set(t, did)
  return t
}
fakeHosts(/^(bsky\.social|pds\.example|i\.ytimg\.com)$/, (url, method, body, headers, raw) => {
  b.calls.push(`${url.hostname} ${url.pathname.replace('/xrpc/', '')}`)
  if (url.hostname === 'i.ytimg.com') {
    if (b.noThumb) return new Response('', { status: 404 })
    return url.pathname.endsWith('/maxresdefault.jpg') ? new Response('', { status: 404 }) : new Response(new Uint8Array([0xff, 0xd8, 1, 2, 3]))
  }
  const nsid = url.pathname.replace('/xrpc/', '')
  if (nsid === 'com.atproto.server.createSession') {
    const p = JSON.parse(body)
    const acct = ACCOUNTS[p.identifier]
    if (b.wrongPassword || !acct || acct.password !== p.password) return err(401, 'AuthenticationRequired', 'Invalid identifier or password')
    b.sessions.push(p.identifier)
    return json(200, { did: acct.did, handle: p.identifier, accessJwt: issue(acct.did), refreshJwt: 'rt:' + acct.did, didDoc: { service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://pds.example' }] } })
  }
  // Everything else must go to the account's own server, with a current token
  if (url.hostname !== 'pds.example') return err(400, 'WrongHost')
  if (nsid === 'com.atproto.server.refreshSession') {
    const did = headers.get('authorization')?.replace('Bearer rt:', '') ?? ''
    if (!Object.values(ACCOUNTS).some((a) => a.did === did)) return err(400, 'ExpiredToken')
    b.refreshes++
    return json(200, { did, accessJwt: issue(did), refreshJwt: 'rt:' + did })
  }
  if (b.expireNext) {
    b.expireNext = false
    b.tokens.clear()
  }
  const did = b.tokens.get(headers.get('authorization')?.replace('Bearer ', '') ?? '')
  if (!did) return err(400, 'ExpiredToken', 'Token has expired')
  if (nsid === 'com.atproto.repo.uploadBlob') {
    assert.ok(raw instanceof Uint8Array)
    b.blobs++
    return json(200, { blob: { $type: 'blob', ref: { $link: 'bafyblob' }, mimeType: headers.get('content-type'), size: raw.length } })
  }
  const p = JSON.parse(body)
  // A session can only write to its own account's repository
  if (p.repo !== did) return err(400, 'InvalidRequest', 'wrong repo')
  if (nsid === 'com.atproto.repo.createRecord') {
    const rkey = 'rk' + ++b.n
    b.records.set(rkey, { did, record: p.record })
    return json(200, { uri: `at://${did}/app.bsky.feed.post/${rkey}`, cid: 'bafy' })
  }
  if (nsid === 'com.atproto.repo.deleteRecord') {
    b.records.delete(p.rkey)
    return json(200, {})
  }
  return err(404, 'MethodNotImplemented')
})

const { db } = await import('../src/db.ts')
const { handleApi } = await import('../src/api.ts')
const { facets } = await import('../src/bluesky.ts')

db.prepare("INSERT INTO channels (id, title, added_ms) VALUES ('UCx', 'Test Channel', 0)").run()
const addVideo = (id: string, is_short = 0, summary: string | null = 'They tested five machines.\nThe Bambino won.') =>
  db.prepare(`INSERT INTO videos (id, channel_id, title, description, published_ms, first_seen_ms, is_short, summary, summary_status) VALUES (?, 'UCx', ?, 'The creator’s own description', 0, 0, ?, ?, 'done')`).run(id, `Title ${id}`, is_short, summary)
for (const id of ['vidA', 'vidB', 'vidC', 'vidD']) addVideo(id)
addVideo('short1', 1, null)
const post = async (path: string, body: unknown): Promise<any> => {
  try {
    return await handleApi('POST', new URL('http://127.0.0.1' + path), body)
  } catch (e: any) {
    return { error: e.message, status: e.status }
  }
}
const video = async (id: string) => ((await handleApi('GET', new URL('http://127.0.0.1/api/videos?limit=100'), undefined)) as any).videos.find((v: any) => v.id === id)
const status = async () => ((await handleApi('GET', new URL('http://127.0.0.1/api/status'), undefined)) as any).bluesky
const lastPost = () => [...b.records.values()].at(-1)!

test('status lists both complete accounts, in .env order, and the length limit', async () => {
  const s = await status()
  assert.equal(s.configured, true)
  assert.deepEqual(s.accounts.map((a: any) => a.handle), ['me.bsky.social', 'work.bsky.social'])
  assert.equal(s.maxGraphemes, 300)
})

test('a wrong app password is explained for that account, and nothing is posted', async () => {
  b.wrongPassword = true
  const r = await post('/api/bluesky/post', { id: 'vidA', text: 'hi', account: 'work.bsky.social' })
  b.wrongPassword = false
  assert.equal(r.status, 401)
  assert.match(r.error, /app password for @work\.bsky\.social/)
  assert.equal(b.records.size, 0)
  const s = await status()
  assert.equal(s.accounts[0].problem, null)
  assert.match(s.accounts[1].problem, /refused/)
})

test('posting makes a link card with the video, its title, our summary and thumbnail', async () => {
  const r = await post('/api/bluesky/post', { id: 'vidA', text: '  A great video.\nWatch it.  ' })
  assert.equal(r.ok, true)
  assert.equal(r.account, 'me.bsky.social', 'without a choice, the first account')
  assert.match(r.url, /^https:\/\/bsky\.app\/profile\/did:plc:me123\/post\/rk\d+$/)
  const { did, record: rec } = lastPost()
  assert.equal(did, 'did:plc:me123')
  assert.equal(rec.$type, 'app.bsky.feed.post')
  assert.equal(rec.text, 'A great video.\nWatch it.')
  assert.ok(!Number.isNaN(Date.parse(rec.createdAt)))
  assert.equal(rec.embed.external.uri, 'https://www.youtube.com/watch?v=vidA')
  assert.equal(rec.embed.external.title, 'Title vidA')
  // The summary on one line, never the creator's description
  assert.equal(rec.embed.external.description, 'They tested five machines. The Bambino won.')
  assert.equal(rec.embed.external.thumb.ref.$link, 'bafyblob')
  assert.equal(rec.embed.external.thumb.mimeType, 'image/jpeg')
  assert.deepEqual((await video('vidA')).bsky_posts, [{ account: 'me.bsky.social', url: r.url }])
})

test('the same video can go to each account once, until its post there is deleted', async () => {
  assert.equal((await post('/api/bluesky/post', { id: 'vidA', text: 'again' })).status, 409)
  const w = await post('/api/bluesky/post', { id: 'vidA', text: 'For work', account: '@Work.bsky.social' })
  assert.equal(w.ok, true)
  assert.equal(w.account, 'work.bsky.social')
  assert.equal(lastPost().did, 'did:plc:work456', 'posted to the work account’s own repository')
  assert.deepEqual((await video('vidA')).bsky_posts.map((p: any) => p.account), ['me.bsky.social', 'work.bsky.social'])
  assert.equal((await post('/api/bluesky/post', { id: 'vidA', text: 'x', account: 'work.bsky.social' })).status, 409)
  // Each account signed in once, and kept its session
  assert.deepEqual(b.sessions, ['me.bsky.social', 'work.bsky.social'])
})

test('an account that isn’t complete in .env can’t be used', async () => {
  const r = await post('/api/bluesky/post', { id: 'vidB', text: 'x', account: 'nopassword.bsky.social' })
  assert.equal(r.status, 400)
  assert.match(r.error, /isn’t one of the Bluesky accounts/)
})

test('text over 300 characters is refused; 300 emoji (graphemes) are fine', async () => {
  const long = await post('/api/bluesky/post', { id: 'vidB', text: 'x'.repeat(301) })
  assert.equal(long.status, 400)
  assert.match(long.error, /301 characters/)
  // Each family emoji is one character to a reader but several code points and 25 bytes
  assert.equal((await post('/api/bluesky/post', { id: 'vidB', text: '👨‍👩‍👧‍👦'.repeat(100) })).ok, true)
})

test('an expired session is refreshed without signing in again', async () => {
  b.expireNext = true
  const before = b.sessions.length
  assert.equal((await post('/api/bluesky/post', { id: 'vidC', text: '' })).ok, true)
  assert.equal(b.refreshes, 1)
  assert.equal(b.sessions.length, before)
})

test('a Short links to its Shorts page; without a summary the card names the channel; a missing thumbnail doesn’t stop the post', async () => {
  b.noThumb = true
  const blobs = b.blobs
  assert.equal((await post('/api/bluesky/post', { id: 'short1', text: 'Short one' })).ok, true)
  b.noThumb = false
  const rec = lastPost().record
  assert.equal(rec.embed.external.uri, 'https://www.youtube.com/shorts/short1')
  assert.equal(rec.embed.external.description, 'Test Channel on YouTube')
  assert.equal(rec.embed.external.thumb, undefined)
  assert.equal(b.blobs, blobs)
})

test('links and hashtags in the text become clickable, with byte offsets', async () => {
  const text = 'Café review 🎉 https://example.com/a?b=1. #coffee #2024 #reviews'
  const f = facets(text)
  const bytes = new TextEncoder().encode(text)
  const slice = (x: any) => new TextDecoder().decode(bytes.slice(x.index.byteStart, x.index.byteEnd))
  assert.deepEqual(f.map(slice), ['https://example.com/a?b=1', '#coffee', '#reviews'])
  assert.equal(f[0].features[0].uri, 'https://example.com/a?b=1')
  assert.equal(f[1].features[0].tag, 'coffee')
  assert.equal((await post('/api/bluesky/post', { id: 'vidD', text })).ok, true)
  assert.deepEqual(lastPost().record.facets, f)
})

test('deleting removes only the chosen account’s post, and that account can post it again', async () => {
  const rkeys = () => new Set([...b.records].filter(([, p]) => p.record.embed.external.uri.endsWith('vidA')).map(([k, p]) => `${p.did} ${k}`))
  assert.equal(rkeys().size, 2)
  assert.deepEqual(await post('/api/bluesky/delete', { id: 'vidA', account: 'work.bsky.social' }), { ok: true })
  assert.deepEqual([...rkeys()].map((k) => k.split(' ')[0]), ['did:plc:me123'])
  assert.deepEqual((await video('vidA')).bsky_posts.map((p: any) => p.account), ['me.bsky.social'])
  assert.equal((await post('/api/bluesky/post', { id: 'vidA', text: 'Second time', account: 'work.bsky.social' })).ok, true)
  // Deleting a post that's already gone is fine
  assert.deepEqual(await post('/api/bluesky/delete', { id: 'vidB', account: 'work.bsky.social' }), { ok: true })
})

test('unknown videos are refused', async () => {
  assert.equal((await post('/api/bluesky/post', { id: 'nope', text: 'x' })).status, 404)
  assert.equal((await post('/api/bluesky/delete', { id: 'nope' })).status, 404)
})

test('removing a channel removes its videos’ post records', async () => {
  await post('/api/channels/remove', { id: 'UCx' })
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM bsky_posts').get() as any).n, 0)
})

test('nothing reached any other host, and only the account’s own server got signed-in calls', () => {
  for (const c of b.calls) assert.match(c, /^(bsky\.social com\.atproto\.server\.createSession|pds\.example |i\.ytimg\.com )/)
})
