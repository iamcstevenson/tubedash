# Tubedash

A self-hosted dashboard of new videos from the YouTube channels you follow, with summaries on demand, an in-page
player, saving to a YouTube playlist and sharing to Bluesky. This file is for AI coding assistants working on it.

## Read first
- `docs/requirements.md`, `docs/architecture.md`, `docs/decisions.md`: what it must do, how it's built, and why.
  Update them in the same change as the code.
- `README.md`: setup and use, for people running their own copy. Keep it in step with behavior.

## Run and test
- Node 23.6+ runs the TypeScript directly; no build step. One dependency: `google-auth-library`.
- `npm test`: all tests in `tests/` (a few seconds). Throwaway database, simulated Google and Bluesky, and
  `tests/fixtures/fake-claude.mjs` instead of the real claude command. Never let a test reach the network or a real
  account.
- To try it, start a test server with its own database, e.g.
  `DB_PATH=/tmp/td.db SUMMARIZER=off node --disable-warning=ExperimentalWarning src/server.ts`.
  YouTube refuses many requests from cloud machines (including embedded playback); the RSS feeds work.
- `.env` holds API keys, the Google OAuth client, Bluesky app passwords and the dashboard password. Never ask for their
  values; ask for setting names or outputs.

## Contracts and boundaries
- `GET /api/sync/export` is a read-only export for companion apps. Its shape is pinned by `tests/sync-export.test.ts`;
  changing it means bumping `formatVersion`.
- Only official, public routes to YouTube: RSS feeds, normal page loads, the embedded player (IFrame Player API), the
  Gemini API's YouTube-link support and the YouTube Data API. No transcript scraping or posing as YouTube's apps.
- Nothing about a particular person's machines, accounts or other projects goes in this repository's tracked files.

## The maintainer's own setup
In the maintainer's private copy, `private/` holds notes about where it runs (never published):
@private/CLAUDE.md
