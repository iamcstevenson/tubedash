// CLAUDE_FALLBACK=off (the server): Gemini only. The claude command doesn't exist, so any attempt to use it would fail the test.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { useTestEnv, fakeGoogle, json, waitFor } from './helpers.ts'

useTestEnv({ GEMINI_API_KEY: 'test-key', CLAUDE_FALLBACK: 'off' })
process.env.CLAUDE_BIN = '/nonexistent/claude'
let gemini: 'ok' | 'video' | 'daily' = 'video'
fakeGoogle(() => {
  if (gemini === 'ok') return json(200, { modelVersion: 'gemini-test', candidates: [{ content: { parts: [{ text: 'One. Two. Three.' }] } }] })
  if (gemini === 'daily') return json(429, { error: { code: 429, message: 'Quota exceeded', details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } })
  return json(400, { error: { code: 400, message: 'Cannot fetch content from the provided URL.' } })
})

const { db, kvSet } = await import('../src/db.ts')
const { wakeSummarizer, resumeSummarizer, summarizerState } = await import('../src/summarize.ts')

db.prepare("INSERT INTO channels (id, title, added_ms) VALUES ('UCx', 'Test Channel', 0)").run()
const DESC = 'A long creator description about a folding phone review, covering the hinge, display, cameras and price.'
function add(id: string, hoursAgo = 0) {
  const t = Date.now() - hoursAgo * 3_600_000
  db.prepare(`INSERT INTO videos (id, channel_id, title, description, published_ms, first_seen_ms, summary_status) VALUES (?, 'UCx', ?, ?, ?, ?, 'queued')`).run(id, 'Title ' + id, DESC, t, t)
}
const row = (id: string) => db.prepare('SELECT summary_status s, summary_source src, summary_error err FROM videos WHERE id = ?').get(id) as any

test('Claude is not offered in the status', () => {
  assert.equal(summarizerState().claude, null)
})

test('an older video Gemini can’t open fails with Gemini’s reason instead of using Claude', async () => {
  add('old', 10)
  wakeSummarizer()
  await waitFor(() => row('old').s === 'failed')
  assert.equal(row('old').src, null)
  assert.match(row('old').err, /couldn’t open the video/)
})

test('while Gemini is paused for the day, videos wait in the queue', async () => {
  gemini = 'daily'
  add('daily')
  resumeSummarizer()
  await waitFor(() => !!summarizerState().gemini?.paused)
  await new Promise((r) => setTimeout(r, 1000))
  assert.equal(row('daily').s, 'queued')
  assert.match(summarizerState().gemini!.paused!.reason!, /summaries wait/)
  // When Gemini is back, the waiting video is summarized from the video
  gemini = 'ok'
  kvSet('gemini_paused_until', '0')
  wakeSummarizer()
  await waitFor(() => row('daily').s === 'done')
  assert.equal(row('daily').src, 'video')
})
