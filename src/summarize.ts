// Works through videos waiting for a summary, one at a time, newest first.
//
// 1. Gemini watches the video itself, through Google's official support for public YouTube links.
// 2. If Gemini isn't set up, can't open the video, or has used its free daily allowance,
//    Claude writes the gist from the title and the creator's description instead,
//    unless CLAUDE_FALLBACK=off (Gemini only): then those videos wait for Gemini or fail.

import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { db, kvGet, kvSet } from './db.ts'
import { config } from './config.ts'

const SYSTEM = 'You summarize YouTube videos for a personal dashboard. Reply with the summary only.'

const PROMPT = `Write a 3-5 line gist of this video. Put each sentence on its own line: 3 to 5 lines, one short sentence each, plain text, no bullets, no heading.
Cover what the video is actually about, the main points or verdict, and anything notable. Be specific (names, numbers, conclusions) rather than generic. Don't restate the title, don't mention sponsors, and don't invent details that aren't in the {source}.

Channel: {channel}
Title: {title}

Creator's description:
{description}
{note}`

const VIDEO_NOTE = '\nBase the gist on what is said and shown in the attached video. The description is only context.\n'
const DESCRIPTION_NOTE = '\nYou can’t watch this video, so base the gist on the title and description. If they say little, write fewer lines rather than guessing.\n'

// Gemini sometimes can't open a brand-new upload yet; keep trying this long before falling back
const VIDEO_RETRY_MS = 6 * 3_600_000
// Pause between videos, to stay well inside Gemini's per-minute limits. Tests set SUMMARY_PAUSE_MS=0.
const PAUSE_MS = Number(process.env.SUMMARY_PAUSE_MS ?? 5000)

type Video = { id: string; channel: string; title: string; description: string }

// What happens to summaries while Gemini is paused
const meanwhile = () => (config.claudeFallback ? 'summaries come from descriptions' : 'summaries wait')

export function buildPrompt(v: Video, source: 'video' | 'description') {
  return PROMPT.replace('{source}', source === 'video' ? 'video' : 'title and description')
    .replace('{channel}', v.channel)
    .replace('{title}', v.title)
    .replace('{description}', v.description.trim() || '(none)')
    .replace('{note}', source === 'video' ? VIDEO_NOTE : DESCRIPTION_NOTE)
}

// ---------- errors ----------

// Stops one summarizer for a while (usage limit, sign-in problem, bad key)
class PauseError extends Error {
  minutes: number
  constructor(message: string, minutes: number) {
    super(message)
    this.minutes = minutes
  }
}
// Gemini couldn't use this particular video (too long, not public yet, still processing)
class VideoError extends Error {}

// ---------- Gemini ----------

// Gemini's daily allowances reset at midnight Pacific time
function minutesToPacificMidnight() {
  const now = new Date()
  const pt = new Date(now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }))
  const msIntoDay = ((pt.getHours() * 60 + pt.getMinutes()) * 60 + pt.getSeconds()) * 1000
  return Math.ceil((86_400_000 - msIntoDay) / 60_000) + 2
}

async function runGemini(v: Video): Promise<{ text: string; model: string }> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.geminiModel)}:generateContent`
  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': config.geminiApiKey },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: SYSTEM }] },
        contents: [{ parts: [{ file_data: { file_uri: `https://www.youtube.com/watch?v=${v.id}` } }, { text: buildPrompt(v, 'video') }] }],
        // Low resolution frames: plenty for a gist, and it stretches the free allowance
        generationConfig: { mediaResolution: 'MEDIA_RESOLUTION_LOW', temperature: 0.3 },
      }),
      signal: AbortSignal.timeout(5 * 60_000),
    })
  } catch (err: any) {
    throw new Error(`Couldn’t reach Gemini: ${err?.message ?? err}`)
  }
  const json: any = await res.json().catch(() => ({}))
  if (!res.ok) {
    const msg: string = json?.error?.message ?? `HTTP ${res.status}`
    const details: any[] = json?.error?.details ?? []
    if (res.status === 429) {
      const daily = details.some((d) => (d.violations ?? []).some((x: any) => /day/i.test(x.quotaId ?? ''))) || /per day|daily/i.test(msg)
      if (daily) throw new PauseError(`Gemini has used today’s free allowance. It starts again after midnight Pacific time; until then, ${meanwhile()}.`, minutesToPacificMidnight())
      const retry = Number(String(details.find((d) => d.retryDelay)?.retryDelay ?? '60').replace(/s$/, ''))
      throw new PauseError('Gemini asked to slow down for a minute.', Math.max(1, Math.ceil(retry / 60)))
    }
    if (res.status === 401 || res.status === 403 || /api key/i.test(msg)) throw new PauseError(`Gemini didn’t accept the API key in .env (${msg}). Until it’s fixed, ${meanwhile()}.`, 60)
    if (res.status === 404) throw new PauseError(`Gemini doesn’t know the model “${config.geminiModel}”. Check GEMINI_MODEL in .env.`, 60)
    if (res.status === 400) throw new VideoError(`Gemini couldn’t open the video: ${msg}`)
    throw new Error(`Gemini: ${msg}`)
  }
  const cand = json?.candidates?.[0]
  const text = (cand?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? '').join('').trim()
  if (!text) throw new VideoError(`Gemini returned no summary${cand?.finishReason ? ` (${cand.finishReason})` : ''}`)
  return { text, model: json?.modelVersion ?? config.geminiModel }
}

// ---------- Claude ----------

function runClaude(prompt: string): Promise<{ text: string; model: string }> {
  return new Promise((resolve, reject) => {
    // A bare, one-shot call: no tools, MCP servers, hooks or saved session, just the prompt
    const args = ['-p', '--model', config.claudeModel, '--system-prompt', SYSTEM, '--tools', '', '--strict-mcp-config',
      '--setting-sources', '', '--no-session-persistence', '--output-format', 'json']
    const child = spawn(config.claudeBin, args, { cwd: tmpdir(), stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    const timer = setTimeout(() => child.kill('SIGTERM'), 5 * 60_000)
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    child.on('error', (e: any) => {
      clearTimeout(timer)
      reject(new PauseError(e?.code === 'ENOENT'
        ? 'Can’t find the claude command. Install Claude Code, or set CLAUDE_BIN in .env to its full path (run `which claude` to find it).'
        : `Couldn’t start Claude Code: ${e?.message ?? e}`, 10))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      let json: any
      try {
        json = JSON.parse(out)
      } catch {
        const msg = (err || out).trim().split('\n').slice(-3).join(' ') || `claude exited with code ${code}`
        return reject(/log ?in|auth|credential/i.test(msg) ? new PauseError(`Claude Code isn’t signed in. Run \`claude\` once in Terminal and sign in. (${msg})`, 10) : new Error(msg))
      }
      const text = String(json.result ?? '').trim()
      if (json.is_error || !text) {
        // Usage limits and sign-in problems affect every video, so stop and try again later
        if (/limit|quota|rate|log ?in|auth|credit|billing/i.test(text)) return reject(new PauseError(`Claude: ${text}`, 30))
        return reject(new Error(text || 'Claude returned an empty summary'))
      }
      resolve({ text, model: Object.keys(json.modelUsage ?? {})[0] ?? config.claudeModel })
    })
    child.stdin.end(prompt)
  })
}

// ---------- tidying ----------

// Splits a paragraph into sentences, without breaking on "St. Louis", "U.S." or "$2.5"
const ABBREV = /\b(?:Mr|Mrs|Ms|Dr|St|Jr|Sr|vs|etc|e\.g|i\.e|U\.S|U\.K|No|Inc|Ltd|Co)\.$/i
function sentences(p: string) {
  const out: string[] = []
  let cur = ''
  for (const piece of p.split(/(?<=[.!?]["”’)]?)\s+(?=["“(]?[A-Z0-9$])/)) {
    cur = cur ? `${cur} ${piece}` : piece
    if (!ABBREV.test(cur)) (out.push(cur), (cur = ''))
  }
  if (cur) out.push(cur)
  return out
}

// Tidies the model's reply into plain lines, one sentence each
export function cleanSummary(text: string) {
  const lines = text
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/\*\*(.*?)\*\*/g, '$1').trim())
    .filter((l) => l && !/^(here(’|')?s (a|the|your)|gist:|summary:)/i.test(l))
  // Some models answer with one paragraph despite the instructions
  return (lines.length < 3 ? lines.flatMap(sentences) : lines).join('\n')
}

// ---------- queue ----------

type Row = Video & { first_seen_ms: number; attempts: number }

const nextRow = db.prepare(`
  SELECT v.id, v.title, v.description, v.first_seen_ms, v.attempts, c.title AS channel
  FROM videos v JOIN channels c ON c.id = v.channel_id
  WHERE v.summary_status IN ('queued', 'waiting') AND v.next_try_ms <= ?
  ORDER BY v.summary_status = 'queued' DESC, v.published_ms DESC
  LIMIT 1`)
const setStatus = db.prepare('UPDATE videos SET summary_status = ?, summary_error = ?, next_try_ms = ? WHERE id = ?')
const saveSummary = db.prepare(`UPDATE videos SET summary = ?, summary_source = ?, summary_model = ?, summary_ms = ?,
  summary_status = 'done', summary_error = NULL WHERE id = ?`)

const pausedUntil = (who: 'gemini' | 'claude') => Number(kvGet(`${who}_paused_until`) ?? 0)
const isPaused = (who: 'gemini' | 'claude') => pausedUntil(who) > Date.now()
const geminiReady = () => !!config.geminiApiKey && !isPaused('gemini')

function pause(who: 'gemini' | 'claude', err: PauseError) {
  kvSet(`${who}_paused_until`, String(Date.now() + err.minutes * 60_000))
  kvSet(`${who}_paused_reason`, err.message)
  console.error(`${who === 'gemini' ? 'Gemini' : 'Claude'} paused for ${err.minutes} min: ${err.message}`)
}

let running = false
let wakeTimer: ReturnType<typeof setTimeout> | null = null
let current: string | null = null

export function summarizerState() {
  const counts = Object.fromEntries((db.prepare(`SELECT summary_status s, COUNT(*) n FROM videos WHERE summary_status IN ('queued','working','waiting') GROUP BY s`).all() as { s: string; n: number }[]).map((r) => [r.s, r.n]))
  const who = (w: 'gemini' | 'claude') => (isPaused(w) ? { until: pausedUntil(w), reason: kvGet(`${w}_paused_reason`) } : null)
  return {
    enabled: config.summarizer !== 'off',
    gemini: config.geminiApiKey ? { model: config.geminiModel, paused: who('gemini') } : null,
    claude: config.claudeFallback ? { model: config.claudeModel, paused: who('claude') } : null,
    current,
    queued: (counts.queued ?? 0) + (counts.working ?? 0),
    waiting: counts.waiting ?? 0,
  }
}

export function resumeSummarizer() {
  kvSet('gemini_paused_until', '0')
  kvSet('claude_paused_until', '0')
  wakeSummarizer()
}

export function wakeSummarizer() {
  if (config.summarizer === 'off') return
  if (wakeTimer) clearTimeout(wakeTimer)
  wakeTimer = setTimeout(() => void work(), 500)
}

async function fromDescription(row: Row) {
  if (row.description.trim().length < 40) {
    setStatus.run('failed', 'No summary from the video, and the description is too short to summarize.', 0, row.id)
    return
  }
  const { text, model } = await runClaude(buildPrompt(row, 'description'))
  saveSummary.run(cleanSummary(text), 'description', model, Date.now(), row.id)
}

// Returns false when nothing can run right now, so the queue stops until later
async function summarizeOne(row: Row): Promise<boolean> {
  if (!config.claudeFallback && !config.geminiApiKey) {
    setStatus.run('failed', 'No summarizer: set GEMINI_API_KEY in .env, or remove CLAUDE_FALLBACK=off.', 0, row.id)
    return true
  }
  if (geminiReady()) {
    try {
      const { text, model } = await runGemini(row)
      saveSummary.run(cleanSummary(text), 'video', model, Date.now(), row.id)
      return true
    } catch (err: any) {
      if (err instanceof PauseError) {
        pause('gemini', err)
        // A short slow-down (or Gemini only): wait for Gemini rather than settle for the description
        if (err.minutes < 10 || !config.claudeFallback) {
          setStatus.run('queued', null, 0, row.id)
          return false
        }
      } else if (err instanceof VideoError && Date.now() - row.first_seen_ms < VIDEO_RETRY_MS) {
        setStatus.run('waiting', `${err.message.replace(/\.$/, '')}. Trying again soon.`, Date.now() + 30 * 60_000, row.id)
        return true
      } else if (!(err instanceof VideoError) && row.attempts < 2) {
        // Network trouble or a Gemini outage: try again, and use the description after the third try
        throw err
      }
      if (!config.claudeFallback) {
        setStatus.run('failed', String(err?.message ?? err), 0, row.id)
        return true
      }
    }
  }
  // Gemini only, and Gemini is paused: wait for it
  if (!config.claudeFallback) {
    setStatus.run('queued', null, 0, row.id)
    return false
  }
  if (isPaused('claude')) {
    setStatus.run('queued', null, 0, row.id)
    return false
  }
  try {
    await fromDescription(row)
  } catch (err) {
    if (err instanceof PauseError) {
      pause('claude', err)
      setStatus.run('queued', null, 0, row.id)
      return false
    }
    throw err
  }
  return true
}

async function work() {
  if (running || config.summarizer === 'off') return
  running = true
  try {
    for (;;) {
      const row = nextRow.get(Date.now()) as Row | undefined
      if (!row) break
      current = row.id
      db.prepare(`UPDATE videos SET summary_status = 'working' WHERE id = ?`).run(row.id)
      let keepGoing = true
      try {
        keepGoing = await summarizeOne(row)
      } catch (err: any) {
        const attempts = row.attempts + 1
        db.prepare('UPDATE videos SET attempts = ? WHERE id = ?').run(attempts, row.id)
        setStatus.run(attempts >= 3 ? 'failed' : 'queued', String(err?.message ?? err), Date.now() + attempts * 10 * 60_000, row.id)
      } finally {
        current = null
      }
      if (!keepGoing) break
      await new Promise((r) => setTimeout(r, PAUSE_MS))
    }
  } finally {
    running = false
  }
}

export function startSummarizer() {
  if (config.summarizer === 'off') return
  // A video left mid-summary when the server stopped goes back in the queue, and videos found
  // while summaries were turned off get a Summarize button
  db.prepare(`UPDATE videos SET summary_status = 'queued' WHERE summary_status = 'working'`).run()
  db.prepare(`UPDATE videos SET summary_status = 'manual' WHERE summary_status = 'off'`).run()
  // Switching from automatic to on-demand summaries: videos still waiting their turn get a Summarize
  // button instead. Only on the switch itself, so videos you ask for later are always finished.
  if (!config.autoSummarize && kvGet('auto_summarize') !== 'off') {
    db.prepare(`UPDATE videos SET summary_status = 'manual', attempts = 0, next_try_ms = 0 WHERE summary_status = 'queued'`).run()
  }
  kvSet('auto_summarize', config.autoSummarize ? 'on' : 'off')
  wakeSummarizer()
  // Picks up waiting videos and the end of a pause
  setInterval(() => void work(), 60_000)
}
