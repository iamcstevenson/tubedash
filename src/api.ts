import { db, kvGet } from './db.ts'
import { config } from './config.ts'
import { authEnabled } from './auth.ts'
import { addChannel, importChannelIds, parseTakeoutCsv, pollAll, isPolling, InputError } from './feeds.ts'
import { summarizerState, wakeSummarizer, resumeSummarizer } from './summarize.ts'
import { blueskyState, postVideo, deletePost, postsFor, BlueskyError } from './bluesky.ts'
import { youtubeState, save, unsave, disconnect, findPlaylist, syncSaved, YouTubeError } from './youtube.ts'

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

let importing: { total: number; done: number; added: number; failed: string[] } | null = null

function listVideos(url: URL) {
  const where: string[] = []
  const args: (string | number)[] = []
  const channel = url.searchParams.get('channel')
  if (channel) (where.push('v.channel_id = ?'), args.push(channel))
  if (url.searchParams.get('shorts') === '0') where.push('v.is_short = 0')
  if (url.searchParams.get('unwatched') === '1') where.push('v.watched = 0')
  if (url.searchParams.get('saved') === '1') where.push('v.saved_item_id IS NOT NULL')
  const days = Number(url.searchParams.get('days'))
  if (days > 0) (where.push('v.published_ms >= ?'), args.push(Date.now() - days * 86_400_000))
  const q = url.searchParams.get('q')?.trim()
  if (q) {
    where.push(`(v.title LIKE ? ESCAPE '\\' OR v.summary LIKE ? ESCAPE '\\' OR v.description LIKE ? ESCAPE '\\' OR c.title LIKE ? ESCAPE '\\')`)
    const like = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`
    args.push(like, like, like, like)
  }
  const before = Number(url.searchParams.get('before'))
  if (before > 0) (where.push('v.published_ms < ?'), args.push(before))
  const limit = Math.min(Number(url.searchParams.get('limit')) || 40, 100)
  const rows = db.prepare(`
    SELECT v.id, v.channel_id, c.title AS channel, v.title, v.description, v.published_ms, v.first_seen_ms, v.is_short,
      v.summary, v.summary_source, v.summary_model, v.summary_status, v.summary_error, v.watched,
      v.saved_item_id IS NOT NULL AS saved
    FROM videos v JOIN channels c ON c.id = v.channel_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY v.published_ms DESC LIMIT ?`).all(...args, limit + 1) as any[]
  const videos = rows.slice(0, limit)
  const posts = postsFor(videos.map((v) => v.id))
  for (const v of videos) v.bsky_posts = posts.get(v.id) ?? []
  return { videos, hasMore: rows.length > limit }
}

function listChannels() {
  return db.prepare(`
    SELECT c.id, c.title, c.handle, c.checked_ms, c.error,
      COUNT(v.id) AS videos, SUM(CASE WHEN v.watched = 0 THEN 1 ELSE 0 END) AS unwatched, MAX(v.published_ms) AS latest_ms
    FROM channels c LEFT JOIN videos v ON v.channel_id = c.id
    GROUP BY c.id ORDER BY c.title COLLATE NOCASE`).all()
}

function status() {
  return {
    lastPollMs: Number(kvGet('last_poll_ms') ?? 0) || null,
    polling: isPolling(),
    pollMinutes: config.pollMinutes,
    backfillDays: config.backfillDays,
    autoSummarize: config.autoSummarize,
    auth: authEnabled(),
    importing,
    summarizer: summarizerState(),
    youtube: youtubeState(),
    bluesky: blueskyState(),
  }
}

// Read-only copy of recent videos for companion apps (see Interfaces in docs/architecture.md)
const SYNC_WINDOW_DAYS = 30

function syncExport() {
  return {
    formatVersion: 1,
    windowDays: SYNC_WINDOW_DAYS,
    lastPollMs: Number(kvGet('last_poll_ms') ?? 0) || null,
    channels: db.prepare('SELECT id, title, handle FROM channels ORDER BY id').all(),
    videos: db.prepare(`
      SELECT id, channel_id, title, description, published_ms, first_seen_ms, is_short, summary, summary_source, summary_status, watched
      FROM videos WHERE published_ms >= ? ORDER BY id`).all(Date.now() - SYNC_WINDOW_DAYS * 86_400_000),
  }
}

const strArray = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

export async function handleApi(method: string, url: URL, body: any): Promise<unknown> {
  const route = `${method} ${url.pathname}`
  switch (route) {
    case 'GET /api/videos':
      return listVideos(url)
    case 'GET /api/channels':
      return { channels: listChannels() }
    case 'GET /api/status':
      return status()
    case 'GET /api/sync/export':
      return syncExport()

    case 'POST /api/channels': {
      const input = String(body?.input ?? '').trim()
      if (!input) throw new HttpError(400, 'Paste a channel link or @handle')
      try {
        return await addChannel(input)
      } catch (err: any) {
        throw new HttpError(err instanceof InputError ? 400 : 502, err?.message ?? String(err))
      }
    }
    case 'POST /api/channels/import': {
      if (importing && importing.done < importing.total) throw new HttpError(409, 'An import is already running')
      const ids = parseTakeoutCsv(String(body?.csv ?? ''))
      if (!ids.length) throw new HttpError(400, 'No channel ids found. Use subscriptions.csv from Google Takeout.')
      const run = { total: ids.length, done: 0, added: 0, failed: [] as string[] }
      importing = run
      ;(async () => {
        for (const id of ids) {
          const r = await importChannelIds([id])
          run.done++
          run.added += r.added
          run.failed.push(...r.failed)
        }
      })().catch((err) => console.error('Import failed', err))
      return { total: ids.length }
    }
    case 'POST /api/channels/remove': {
      const id = String(body?.id ?? '')
      db.prepare('DELETE FROM videos WHERE channel_id = ?').run(id)
      db.prepare('DELETE FROM channels WHERE id = ?').run(id)
      return { ok: true }
    }

    case 'POST /api/videos/watched': {
      const ids = strArray(body?.ids)
      const watched = body?.watched === false ? 0 : 1
      const stmt = db.prepare('UPDATE videos SET watched = ? WHERE id = ?')
      for (const id of ids) stmt.run(watched, id)
      return { ok: true }
    }
    case 'POST /api/videos/watched-all': {
      const channel = typeof body?.channel === 'string' ? body.channel : null
      if (channel) db.prepare('UPDATE videos SET watched = 1 WHERE channel_id = ?').run(channel)
      else db.prepare('UPDATE videos SET watched = 1').run()
      return { ok: true }
    }
    case 'POST /api/videos/summarize': {
      if (config.summarizer === 'off') throw new HttpError(400, 'Summaries are turned off (SUMMARIZER=off in .env)')
      const id = String(body?.id ?? '')
      const r = db.prepare(`UPDATE videos SET summary_status = 'queued', summary_error = NULL, attempts = 0, next_try_ms = 0 WHERE id = ? AND summary_status != 'working'`).run(id)
      if (!r.changes) throw new HttpError(404, 'Video not found, or it’s being summarized right now')
      wakeSummarizer()
      return { ok: true }
    }

    case 'POST /api/videos/save': {
      const id = String(body?.id ?? '')
      try {
        if (body?.saved === false) await unsave(id)
        else await save(id)
      } catch (err: any) {
        throw err instanceof YouTubeError ? new HttpError(err.status, err.message) : err
      }
      return { ok: true, youtube: youtubeState() }
    }
    case 'POST /api/youtube/refresh':
      try {
        await findPlaylist()
        await syncSaved()
      } catch (err: any) {
        throw err instanceof YouTubeError ? new HttpError(err.status, err.message) : err
      }
      return { ok: true, youtube: youtubeState() }
    case 'POST /api/youtube/disconnect':
      await disconnect()
      return { ok: true }

    case 'POST /api/bluesky/post':
      try {
        return { ok: true, ...(await postVideo(String(body?.id ?? ''), body?.text, body?.account)) }
      } catch (err: any) {
        throw err instanceof BlueskyError ? new HttpError(err.status, err.message) : err
      }
    case 'POST /api/bluesky/delete':
      try {
        await deletePost(String(body?.id ?? ''), body?.account)
      } catch (err: any) {
        throw err instanceof BlueskyError ? new HttpError(err.status, err.message) : err
      }
      return { ok: true }

    case 'POST /api/refresh':
      void pollAll().catch((err) => console.error('Feed check failed', err))
      return { ok: true }
    case 'POST /api/summarizer/resume':
      resumeSummarizer()
      return { ok: true }
  }
  throw new HttpError(404, 'Not found')
}
