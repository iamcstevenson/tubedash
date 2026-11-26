// Finds new videos through each channel's public RSS feed: no API key, no sign-in.
// A feed lists a channel's 15 newest uploads, including Shorts and scheduled streams.

import { db, kvSet } from './db.ts'
import { config } from './config.ts'
import { wakeSummarizer } from './summarize.ts'
import { syncSaved } from './youtube.ts'

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'

export class InputError extends Error {}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
function decodeEntities(s: string) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
    return ENTITIES[e.toLowerCase()] ?? m
  })
}

export type FeedEntry = { id: string; title: string; description: string; publishedMs: number; isShort: boolean }
export type Feed = { channelId: string; title: string; entries: FeedEntry[] }

const tag = (xml: string, name: string) => {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))
  return m ? decodeEntities(m[1]).trim() : ''
}

export function parseFeed(xml: string): Feed {
  const head = xml.split('<entry>')[0]
  const channelId = 'UC' + tag(head, 'yt:channelId').replace(/^UC/, '')
  const entries: FeedEntry[] = []
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const e = m[1]
    const id = tag(e, 'yt:videoId')
    if (!id) continue
    entries.push({
      id,
      title: tag(e, 'title'),
      description: tag(e, 'media:description'),
      publishedMs: Date.parse(tag(e, 'published')) || Date.now(),
      isShort: e.includes('youtube.com/shorts/'),
    })
  }
  return { channelId, title: tag(head, 'title'), entries }
}

async function fetchText(url: string) {
  const res = await fetch(url, {
    headers: { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9' },
    signal: AbortSignal.timeout(20_000),
  })
  return { status: res.status, text: res.ok ? await res.text() : '' }
}

export async function fetchFeed(channelId: string): Promise<Feed> {
  const { status, text } = await fetchText(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`)
  if (status === 404) throw new Error('YouTube has no feed for this channel (it may have been deleted)')
  if (status !== 200) throw new Error(`Feed answered HTTP ${status}`)
  return parseFeed(text)
}

// Turns whatever was pasted (an @handle, a channel or video link, or a UC... id) into a channel id
export async function resolveChannelId(input: string): Promise<string> {
  const s = input.trim()
  const direct = s.match(/(?:^|\/channel\/)(UC[\w-]{22})(?:$|[/?#])/)
  if (direct) return direct[1]

  let url: string
  if (/^@[\w.\-]+$/.test(s)) url = `https://www.youtube.com/${s}`
  else if (/^[\w.\-]+$/.test(s)) url = `https://www.youtube.com/@${s}`
  else {
    try {
      const u = new URL(/^https?:\/\//.test(s) ? s : `https://${s}`)
      if (!/(^|\.)youtube\.com$|^youtu\.be$/.test(u.hostname)) throw new Error()
      url = u.hostname === 'youtu.be' ? `https://www.youtube.com/watch?v=${u.pathname.slice(1)}` : `https://www.youtube.com${u.pathname}${u.search}`
    } catch {
      throw new InputError('That doesn’t look like a YouTube channel. Paste a channel link, an @handle or a video link.')
    }
  }
  const { status, text } = await fetchText(url)
  if (status === 404) throw new InputError('YouTube couldn’t find that channel')
  if (status !== 200) throw new Error(`YouTube answered HTTP ${status}`)
  const isVideo = /[?&]v=/.test(url) || url.includes('/shorts/')
  const id = isVideo
    ? text.match(/"videoDetails":\{[^}]*?"channelId":"(UC[\w-]{22})"/)?.[1] ?? text.match(/"channelId":"(UC[\w-]{22})"/)?.[1]
    : text.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/)?.[1] ??
      text.match(/<meta itemprop="identifier" content="(UC[\w-]{22})"/)?.[1] ??
      text.match(/"externalId":"(UC[\w-]{22})"/)?.[1]
  if (!id) throw new InputError('Couldn’t find a channel on that page')
  return id
}

const insertVideo = db.prepare(`
  INSERT INTO videos (id, channel_id, title, description, published_ms, first_seen_ms, is_short, summary_status)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET title = excluded.title, description = excluded.description, is_short = excluded.is_short
`)
const existing = db.prepare('SELECT 1 FROM videos WHERE id = ?')

// Stores a feed's videos. New uploads are queued for a summary. On a channel's first check,
// only videos from the last BACKFILL_DAYS are queued; older ones wait for you to ask.
export function storeFeed(feed: Feed, firstCheck: boolean) {
  const now = Date.now()
  const cutoff = now - config.backfillDays * 86_400_000
  let added = 0
  for (const e of feed.entries) {
    const isNew = !existing.get(e.id)
    const status = config.summarizer === 'off' ? 'off'
      : !config.autoSummarize || (firstCheck && e.publishedMs < cutoff) ? 'manual'
      : 'queued'
    insertVideo.run(e.id, feed.channelId, e.title, e.description, e.publishedMs, now, e.isShort ? 1 : 0, status)
    if (isNew) added++
  }
  db.prepare('UPDATE channels SET title = ?, checked_ms = ?, error = NULL WHERE id = ?').run(feed.title, now, feed.channelId)
  if (added) wakeSummarizer()
  return added
}

export async function addChannel(input: string) {
  const id = await resolveChannelId(input)
  const known = db.prepare('SELECT id, title FROM channels WHERE id = ?').get(id) as { id: string; title: string } | undefined
  if (known) return { id, title: known.title, added: false }
  const feed = await fetchFeed(id)
  const handle = input.trim().match(/@([\w.\-]+)/)?.[1] ?? null
  db.prepare('INSERT INTO channels (id, title, handle, added_ms) VALUES (?, ?, ?, ?)').run(id, feed.title || id, handle, Date.now())
  storeFeed(feed, true)
  return { id, title: feed.title, added: true }
}

// Google Takeout → YouTube → subscriptions.csv has a header row, then "Channel Id,Channel Url,Channel Title"
export function parseTakeoutCsv(csv: string) {
  return [...new Set(csv.match(/UC[\w-]{22}/g) ?? [])]
}

export async function importChannelIds(ids: string[]) {
  let added = 0
  const failed: string[] = []
  for (const id of ids) {
    try {
      if ((await addChannel(id)).added) added++
    } catch (err: any) {
      failed.push(`${id}: ${err?.message ?? err}`)
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  return { added, failed }
}

let polling = false
export async function pollAll() {
  if (polling) return
  polling = true
  try {
    const channels = db.prepare('SELECT id, checked_ms FROM channels').all() as { id: string; checked_ms: number | null }[]
    for (const c of channels) {
      try {
        storeFeed(await fetchFeed(c.id), c.checked_ms === null)
      } catch (err: any) {
        db.prepare('UPDATE channels SET error = ? WHERE id = ?').run(String(err?.message ?? err), c.id)
      }
      await new Promise((r) => setTimeout(r, 250))
    }
    kvSet('last_poll_ms', String(Date.now()))
    // Pick up videos added to or removed from the TubeDash playlist in the YouTube app
    await syncSaved().catch((err) => console.error('Playlist sync failed:', err?.message ?? err))
  } finally {
    polling = false
  }
}

export const isPolling = () => polling

export function startPolling() {
  pollAll().catch((err) => console.error('Feed check failed', err))
  setInterval(() => pollAll().catch((err) => console.error('Feed check failed', err)), config.pollMinutes * 60_000)
}
