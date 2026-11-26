import { fileURLToPath } from 'node:url'

const env = process.env
const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d)

// Bluesky accounts to share to: BLUESKY_HANDLE and BLUESKY_APP_PASSWORD, then _2, _3 … for more. Each may set
// BLUESKY_SERVICE (or _2 …) if it isn't hosted by Bluesky. An account needs both a handle and an app password.
function blueskyAccounts() {
  const out: { handle: string; appPassword: string; service: string }[] = []
  for (let i = 1; i <= 10; i++) {
    const n = i === 1 ? '' : `_${i}`
    const handle = env[`BLUESKY_HANDLE${n}`]?.trim().replace(/^@/, '').toLowerCase() || ''
    const appPassword = env[`BLUESKY_APP_PASSWORD${n}`]?.trim() || ''
    if (!handle || !appPassword || out.some((a) => a.handle === handle)) continue
    out.push({ handle, appPassword, service: env[`BLUESKY_SERVICE${n}`]?.trim() || 'https://bsky.social' })
  }
  return out
}


export const config = {
  port: num(env.PORT, 4749),
  host: env.HOST || '127.0.0.1',
  // Optional dashboard password. Required when HOST isn't this machine only (see server.ts).
  password: env.TUBEDASH_PASSWORD ?? '',
  allowedHosts: (env.ALLOWED_HOSTS ?? '').split(',').map((h) => h.trim()).filter(Boolean),
  // At most 24 days: Node's timers can't wait longer (about 24.8 days) and would fire every millisecond instead
  pollMinutes: Math.min(num(env.POLL_MINUTES, 15), 24 * 24 * 60),
  // SUMMARIZER=off turns summaries off entirely
  summarizer: env.SUMMARIZER?.trim() === 'off' ? 'off' : 'on',
  geminiApiKey: env.GEMINI_API_KEY?.trim() || '',
  geminiModel: env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash',
  claudeModel: env.CLAUDE_MODEL?.trim() || 'sonnet',
  claudeBin: env.CLAUDE_BIN?.trim() || 'claude',
  // CLAUDE_FALLBACK=off: Gemini only. Videos Gemini can't summarize fail instead of using Claude (used on the server).
  claudeFallback: env.CLAUDE_FALLBACK?.trim().toLowerCase() !== 'off',
  // off (default): summaries are written only when you click Summarize, to save Gemini and Claude allowance.
  // on: every new video is summarized as soon as it's found.
  autoSummarize: env.AUTO_SUMMARIZE?.trim().toLowerCase() === 'on',
  backfillDays: num(env.BACKFILL_DAYS, 7),
  // Saving to a YouTube playlist: OAuth client from Google Cloud (Desktop app type), and the playlist's name
  googleClientId: env.GOOGLE_CLIENT_ID?.trim() || '',
  googleClientSecret: env.GOOGLE_CLIENT_SECRET?.trim() || '',
  youtubePlaylist: env.YOUTUBE_PLAYLIST?.trim() || 'TubeDash',
  // Sharing to Bluesky: handles and app passwords (never main passwords). None: no Share button.
  blueskyAccounts: blueskyAccounts(),
  dbPath: env.DB_PATH || fileURLToPath(new URL('../data/tubedash.db', import.meta.url)),
}
