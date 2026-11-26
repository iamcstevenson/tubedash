// Shared test setup. Each test file runs in its own process with its own throwaway database,
// and never talks to the real Google or Claude: fetch and the claude command are replaced.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Call before importing anything from src/: the database path and settings are read at import time
export function useTestEnv(extra: Record<string, string> = {}) {
  process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'tubedash-test-')), 'test.db')
  process.env.CLAUDE_BIN = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url))
  // No pause between summaries, so one test's leftover wait can't spill into the next
  process.env.SUMMARY_PAUSE_MS = '0'
  for (const k of ['GEMINI_API_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'AUTO_SUMMARIZE', 'SUMMARIZER']) delete process.env[k]
  for (const k of Object.keys(process.env)) if (k.startsWith('BLUESKY_')) delete process.env[k]
  Object.assign(process.env, extra)
}

export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

type Handler = (url: URL, method: string, body: string, headers: Headers, raw: unknown) => Response | Promise<Response>

// Routes requests for hosts matching `hosts` to `handler`; anything else is refused, so a test can't reach the internet
export function fakeHosts(hosts: RegExp, handler: Handler) {
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const url = new URL(input instanceof URL || typeof input === 'string' ? String(input) : input.url)
    if (!hosts.test(url.hostname)) throw new Error(`Test tried to reach ${url.hostname}`)
    const body = init.body && !(init.body instanceof Uint8Array) ? String(init.body) : ''
    return handler(url, (init.method ?? 'GET').toUpperCase(), body, new Headers(init.headers ?? {}), init.body)
  }) as typeof fetch
}

export const fakeGoogle = (handler: Handler) => fakeHosts(/googleapis\.com$/, handler)

export async function waitFor(check: () => boolean, ms = 20_000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('Timed out waiting')
    await new Promise((r) => setTimeout(r, 100))
  }
}
