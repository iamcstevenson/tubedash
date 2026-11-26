import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { config } from './config.ts'

mkdirSync(dirname(config.dbPath), { recursive: true })

export const db = new DatabaseSync(config.dbPath)

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;

  CREATE TABLE IF NOT EXISTS kv (
    key TEXT PRIMARY KEY,
    value TEXT
  );

  CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY,            -- UC... channel id
    title TEXT NOT NULL,
    handle TEXT,                    -- @name, when known
    added_ms INTEGER NOT NULL,
    checked_ms INTEGER,             -- last successful feed check
    error TEXT                      -- last feed error, cleared on success
  );

  -- summary_status: queued, working, done, waiting (Gemini couldn't open a new upload yet),
  -- manual (older video: summarized only when you ask), failed, off (summaries turned off)
  CREATE TABLE IF NOT EXISTS videos (
    id TEXT PRIMARY KEY,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    published_ms INTEGER NOT NULL,
    first_seen_ms INTEGER NOT NULL,
    is_short INTEGER NOT NULL DEFAULT 0,
    summary TEXT,
    summary_source TEXT,            -- video (Gemini watched it) or description (Claude)
    summary_model TEXT,
    summary_ms INTEGER,
    summary_status TEXT NOT NULL,
    summary_error TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_try_ms INTEGER NOT NULL DEFAULT 0,
    watched INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS videos_published ON videos(published_ms DESC);
  CREATE INDEX IF NOT EXISTS videos_status ON videos(summary_status, next_try_ms);
`)
db.exec('PRAGMA foreign_keys = ON')

// Columns added after the first release. Older databases get them on startup.
const videoColumns = new Set((db.prepare('PRAGMA table_info(videos)').all() as { name: string }[]).map((c) => c.name))
// The video's entry in the YouTube playlist, while it's saved there
if (!videoColumns.has('saved_item_id')) db.exec('ALTER TABLE videos ADD COLUMN saved_item_id TEXT')
if (!videoColumns.has('saved_ms')) db.exec('ALTER TABLE videos ADD COLUMN saved_ms INTEGER')

// A video's posts on Bluesky while they exist, at most one per account (handle as in .env)
db.exec(`
  CREATE TABLE IF NOT EXISTS bsky_posts (
    video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
    account TEXT NOT NULL,
    uri TEXT NOT NULL,               -- at://did/app.bsky.feed.post/rkey
    posted_ms INTEGER NOT NULL,
    PRIMARY KEY (video_id, account)
  );
`)

export function kvGet(key: string): string | null {
  const row = db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined
  return row?.value ?? null
}

export function kvSet(key: string, value: string) {
  db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
}
