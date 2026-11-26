// The summary queue against a simulated Gemini, with a fake claude command for the fallback
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { useTestEnv, fakeGoogle, json, waitFor } from './helpers.ts'

useTestEnv({ GEMINI_API_KEY: 'test-key' })
let gemini: 'ok' | 'video' | 'daily' | 'key' = 'ok'
const asked: string[] = []
fakeGoogle((url, _m, body) => {
  asked.push(JSON.parse(body).contents[0].parts[0].file_data.file_uri.split('v=')[1])
  if (gemini === 'ok') return json(200, { modelVersion: 'gemini-test', candidates: [{ content: { parts: [{ text: 'Line one is here. Line two follows. Line three ends it.' }] } }] })
  if (gemini === 'daily') return json(429, { error: { code: 429, message: 'Quota exceeded', details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } })
  if (gemini === 'key') return json(400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.' } })
  return json(400, { error: { code: 400, message: 'Cannot fetch content from the provided URL.' } })
})

const { db, kvSet } = await import('../src/db.ts')
const { wakeSummarizer, resumeSummarizer, summarizerState } = await import('../src/summarize.ts')
const { storeFeed } = await import('../src/feeds.ts')

db.prepare("INSERT INTO channels (id, title, added_ms) VALUES ('UCx', 'Test Channel', 0)").run()
const DESC = 'A long creator description about a folding phone review, covering the hinge, display, cameras and price.'
function add(id: string, hoursAgo = 0, description = DESC) {
  const t = Date.now() - hoursAgo * 3_600_000
  db.prepare(`INSERT INTO videos (id, channel_id, title, description, published_ms, first_seen_ms, summary_status) VALUES (?, 'UCx', ?, ?, ?, ?, 'queued')`).run(id, 'Title ' + id, description, t, t)
}
const row = (id: string) => db.prepare('SELECT summary_status s, summary_source src, summary_model model, summary, summary_error err FROM videos WHERE id = ?').get(id) as any
const settle = async () => {
  await new Promise((r) => setTimeout(r, 50))
  await waitFor(() => !summarizerState().queued && !summarizerState().current)
}

test('Gemini summarizes from the video', async () => {
  add('ok')
  wakeSummarizer()
  await settle()
  assert.deepEqual([row('ok').s, row('ok').src, row('ok').model], ['done', 'video', 'gemini-test'])
  assert.equal(row('ok').summary, 'Line one is here.\nLine two follows.\nLine three ends it.')
})

test('a new upload Gemini can’t open waits; an older one falls back to Claude', async () => {
  gemini = 'video'
  add('new', 1)
  add('old', 10)
  resumeSummarizer()
  await settle()
  assert.equal(row('new').s, 'waiting')
  assert.match(row('new').err, /couldn’t open the video.*Trying again soon/)
  assert.deepEqual([row('old').s, row('old').src, row('old').model], ['done', 'description', 'claude-fake'])
})

test('Gemini’s daily limit pauses it until midnight Pacific and uses Claude meanwhile', async () => {
  gemini = 'daily'
  add('daily')
  resumeSummarizer()
  await settle()
  assert.deepEqual([row('daily').s, row('daily').src], ['done', 'description'])
  const paused = summarizerState().gemini?.paused
  assert.ok(paused && paused.until > Date.now() + 60_000, 'Gemini should be paused')
  assert.match(paused!.reason!, /today’s free allowance/)
})

test('a rejected Gemini key pauses Gemini; a too-short description fails instead of inventing', async () => {
  kvSet('gemini_paused_until', '0')
  gemini = 'key'
  add('badkey')
  add('short', 0, 'hi')
  wakeSummarizer()
  await settle()
  assert.equal(row('badkey').src, 'description')
  assert.match(summarizerState().gemini?.paused?.reason ?? '', /didn’t accept the API key/)
  assert.equal(row('short').s, 'failed')
  assert.equal(row('short').summary, null)
})

test('on demand (the default): new videos from a feed wait for a click', () => {
  storeFeed({ channelId: 'UCx', title: 'Test Channel', entries: [{ id: 'fresh', title: 'Fresh', description: DESC, publishedMs: Date.now(), isShort: false }] }, false)
  assert.equal(row('fresh').s, 'manual')
})
