// /api/sync/export is read by companion apps. Its shape is a contract: if this test has to change, bump
// formatVersion. See "Interfaces" in docs/architecture.md.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { useTestEnv } from './helpers.ts'

useTestEnv()
const { db, kvSet } = await import('../src/db.ts')
const { handleApi } = await import('../src/api.ts')

test('sync export keeps formatVersion 1 and its exact fields', async () => {
  db.prepare("INSERT INTO channels (id, title, handle, added_ms) VALUES ('UCx', 'Test Channel', 'test', 0)").run()
  const insert = db.prepare(`INSERT INTO videos (id, channel_id, title, published_ms, first_seen_ms, summary_status) VALUES (?, 'UCx', ?, ?, ?, 'manual')`)
  insert.run('recent', 'Recent', Date.now() - 86_400_000, Date.now())
  insert.run('old', 'Old', Date.now() - 40 * 86_400_000, Date.now())
  kvSet('last_poll_ms', '1234')

  const out: any = await handleApi('GET', new URL('http://127.0.0.1/api/sync/export'), undefined)
  assert.deepEqual(Object.keys(out), ['formatVersion', 'windowDays', 'lastPollMs', 'channels', 'videos'])
  assert.equal(out.formatVersion, 1)
  assert.equal(out.windowDays, 30)
  assert.equal(out.lastPollMs, 1234)
  assert.deepEqual(out.channels.map((c: object) => ({ ...c })), [{ id: 'UCx', title: 'Test Channel', handle: 'test' }])
  assert.deepEqual(out.videos.map((v: any) => v.id), ['recent'], 'only the last 30 days')
  assert.deepEqual(Object.keys(out.videos[0]), ['id', 'channel_id', 'title', 'description', 'published_ms', 'first_seen_ms', 'is_short', 'summary', 'summary_source', 'summary_status', 'watched'])
})
