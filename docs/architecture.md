# Architecture

## Overview

```
YouTube RSS feeds ──► feeds.ts ──► SQLite (data/tubedash.db) ◄── api.ts ◄── browser (public/)
                                         ▲
                     summarize.ts ───────┤
                       ├─ Gemini API (watches the public video)
                       └─ Claude Code CLI (title + description fallback)
                                         │
                     youtube.ts ─────────┤
                       └─ YouTube Data API (save to / read the TubeDash playlist, OAuth)
                                         │
                     bluesky.ts ─────────┘
                       └─ Bluesky API (post a video share, delete it; app password)
```

One Node.js process (`src/server.ts`) does everything. It runs on a Mac or on a small Linux server (see [Running on a Linux server](#running-on-a-linux-server)): it serves the page, answers the page's API calls,
checks feeds on a timer and works through the summary queue. Besides what's built into Node 23.6+ (including
`node:sqlite`), it uses one library: Google's official `google-auth-library`, for the YouTube sign-in.

## Components

| File | Responsibility |
|---|---|
| `src/auth.ts` | The optional password: sign-in page, sessions, wrong-password limit. |
| `src/server.ts` | HTTP server on 127.0.0.1:4749. Serves `public/`, routes `/api/*`, blocks other host names and cross-site requests. Starts polling and the summarizer. |
| `src/config.ts` | Reads settings from `.env` (port, poll interval, Gemini key and model, Claude model, automatic or on-demand summaries, backfill days, Google OAuth client, playlist name). |
| `src/db.ts` | SQLite schema (`channels`, `videos`, `kv`) and small key-value helpers. |
| `src/feeds.ts` | Turns a pasted link or @handle into a channel id, reads each channel's RSS feed, stores new videos, imports a Takeout CSV. |
| `src/summarize.ts` | The summary queue: one video at a time, newest first. Gemini first, Claude as fallback, with pauses and retries. |
| `src/youtube.ts` | Saving to YouTube: the sign-in (OAuth with PKCE, token kept in `kv`), finding the playlist by name, save, unsave, and syncing saved state from the playlist after each feed check. Turns Google errors into sidebar messages. |
| `src/bluesky.ts` | Sharing to Bluesky: the accounts from `.env` (`BLUESKY_HANDLE`, then `_2` … `_10`); signs in to each with its app password (sessions kept in memory and refreshed, not stored), uploads the thumbnail, creates the post with a link card and link/hashtag facets, deletes it. Checks Bluesky's 300-character limit. |
| `src/api.ts` | JSON endpoints for the page: list videos and channels, status, add/remove/import channels, mark watched, redo summary, save/unsave, YouTube refresh and disconnect, Bluesky post and delete; plus the read-only sync export for companion apps (see Interfaces). `server.ts` also handles `/oauth/start` and `/oauth/callback`. |
| `public/` | The page: plain HTML, CSS and JavaScript, no build step. Polls `/api/status` every 15 s and updates cards in place. Plays videos in a dialog with YouTube's IFrame Player API, loaded from youtube.com the first time a video is played. |
| `deploy/` | Running on a Linux server: `setup.sh` (one-time setup), `deploy.sh` (update and restart), the `tubedash` systemd service, and the nightly `backup.sh` / `restore.sh` with their timer. |
| `launchd/` | Template for running Tubedash in the background on a Mac. |
| `tests/` | `npm test`: Node's built-in test runner, a throwaway database, simulated Google, and `fixtures/fake-claude.mjs` standing in for the claude command. |

## Data

- **bsky_posts:** a video's Bluesky posts while they exist: video, account (handle as in `.env`), post URI and time. At
  most one per video and account; removed with the video.
- **channels:** id (UC…), title, handle, when added, last successful check, last error.
- **videos:** id, channel, title, description, published time, first seen time, Short or not, summary, where the
  summary came from (`video` or `description`), which model wrote it, summary status, retry bookkeeping, watched,
  its entry in the YouTube playlist while saved (`saved_item_id`, `saved_ms`).
- **kv:** last poll time; pause-until times and reasons for Gemini and Claude; the YouTube refresh token, channel
  name, playlist id, title and count, and the current YouTube problem message, if any; a problem message per Bluesky account.

Summary statuses: `queued` → `working` → `done`; `waiting` (Gemini couldn't open a new upload yet, retry in 30 min);
`manual` (shows a Summarize button: every new video when summaries are on demand, the default; with `AUTO_SUMMARIZE=on`, only videos older than `BACKFILL_DAYS` when the channel was added); `failed`; `off`.

## Outside services and their risks

| Service | Used for | Cost | Risk and how it's handled |
|---|---|---|---|
| YouTube RSS feeds | Finding new videos | Free, no key | Only the 15 newest per channel: fine at a 15-minute poll. Feed errors are shown per channel. |
| YouTube channel pages | Turning an @handle or link into a channel id (once, when adding) | Free | Page layout could change; affects only adding channels by handle. Takeout import doesn't depend on it. |
| Gemini API (YouTube URL input) | Summaries from the video itself | Free tier: up to 8 h of video a day | Preview feature: pricing and limits may change. Daily limit → Claude until midnight Pacific. New uploads it can't open → retry for 6 h. Bad key or model → paused with a message. |
| Claude Code CLI | Summaries from title and description (not on the server: `CLAUDE_FALLBACK=off`) | My Claude plan | Usage limits → paused with a message. Missing or signed-out CLI → paused with instructions. |
| YouTube embedded player (IFrame Player API) | Playing videos inside Tubedash; the browser loads it straight from youtube.com | Free | Part of YouTube API Services. Creators can block embedding (→ Open on YouTube). Safari usually blocks YouTube's sign-in inside the player, so Premium may not apply there. YouTube sees what's played and may set its cookies, as on youtube.com. |
| YouTube Data API (OAuth) | Saving to and reading the TubeDash playlist | Free: 10,000 units a day (save or unsave 50, reading 1 per 50 videos) | About 200 saves a day; quota errors are explained. Sign-in revoked → sidebar asks to reconnect. The Google app is published (In production, unverified), so the sign-in no longer expires weekly; while it was in Testing it did. Its home page, privacy policy and terms are at https://iamcstevenson.github.io/tubedash/. Playlist deleted or renamed → message, never recreated. |
| Bluesky API (AT Protocol) | Sharing a video when I press Post | Free | Sign-ins are limited (30 per 5 minutes, 300 a day), so the session is reused and refreshed. Wrong app password → sidebar message. Thumbnail missing or rejected → posts without it. Bluesky could change its API; affects only sharing. |
| Tailscale | Private access from your computer and phone | Free | Served on port 8443, leaving Tailscale's default port for anything else on the machine. |
| A small server and rclone storage (optional) | Running around the clock, and nightly backups | Whatever you already pay; e.g. Cloudflare R2 is free under 10 GB | Only if you use `deploy/`. |

## Running on a Linux server

`deploy/` runs Tubedash on a small Ubuntu server reached over Tailscale, so it checks channels around the clock.

| Piece | Choice |
|---|---|
| Code | `/opt/tubedash`, cloned by `deploy/setup.sh` (`REPO=…`). A private fork is read with a read-only deploy key that `setup.sh` makes (`/etc/tubedash/deploy_key`). |
| Process | `deploy/tubedash.service` runs `node --env-file-if-exists=.env src/server.ts` as system user `tubedash`, with `Restart=always`. It can only write `/var/lib/tubedash`. |
| Data | `DB_PATH=/var/lib/tubedash/tubedash.db`. |
| Settings | `/opt/tubedash/.env` (owner `tubedash`, mode 600): your settings plus `DB_PATH`, `ALLOWED_HOSTS=<the server's Tailscale name>` and, without Claude Code on the server, `CLAUDE_FALLBACK=off`. |
| Access | `tailscale serve --bg --https=8443 4749`: `https://<server>.<tailnet>.ts.net:8443`, tailnet only. |
| Summaries | Gemini only with `CLAUDE_FALLBACK=off`: a video Gemini can't open fails with Gemini's reason, and while Gemini is paused, requested summaries wait. |
| YouTube sign-in | Google returns the sign-in only to `127.0.0.1:4749`, so reconnecting goes through an SSH tunnel from your computer (see the README). |
| Backups | `tubedash-backup.timer`, nightly at about 10:45 UTC: `deploy/backup.sh` copies the database with `sqlite3 .backup`, checks it and uploads it with rclone to `REMOTE` from `/etc/tubedash/backup.env`, keeping 14 days. `deploy/restore.sh` brings one back into a root-only folder. Use an encrypted remote: the database holds the YouTube sign-in. |
| Updates | `deploy/deploy.sh` (as root on the server, or `ssh <server> /opt/tubedash/deploy/deploy.sh`) pulls `main`, runs `npm ci`, updates the units if they changed and restarts. |

## Interfaces

**`GET /api/sync/export`** is a read-only copy of recent videos for companion apps (the maintainer's own iPhone app reads
it). Treat it as a contract:

- Shape (`formatVersion: 1`): `{ formatVersion, windowDays: 30, lastPollMs, channels: [{ id, title, handle }],
  videos: [{ id, channel_id, title, description, published_ms, first_seen_ms, is_short, summary, summary_source,
  summary_status, watched }] }`, videos from the last 30 days.
- `tests/sync-export.test.ts` pins this exact shape. Adding, renaming or removing a field means bumping
  `formatVersion`.

## Security

- Listens only on 127.0.0.1. Requests for any other host name are refused unless listed in `ALLOWED_HOSTS`.
- Optional password (`TUBEDASH_PASSWORD`, `src/auth.ts`): a sign-in page, then a random 90-day session cookie (HttpOnly,
  SameSite=Lax, Secure behind HTTPS) kept as a hash in `kv`. Every page and API call needs it, or the password as a
  bearer token. Eight wrong passwords from one address lock it out for 15 minutes. A changed password (noticed through a
  salted scrypt fingerprint) ends every session. With `HOST` not loopback and no password, the server won't start.
- POST requests must be JSON from an allowed origin, so other websites can't act through the browser.
- The Gemini key, the Google OAuth client and the Bluesky app password live in `.env`, which is git-ignored. The app
  password can post and delete as me but not change the account, and is revocable in Bluesky's settings.
- The YouTube refresh token lives in the database (on the server, readable only by `tubedash` and root, and encrypted in backups). Its scope (`youtube`) is the narrowest that can change
  playlists, and it allows managing the account, so the database must stay private. **Disconnect** revokes it.
- Connecting YouTube only works from 127.0.0.1 (Google's loopback redirect), with a random `state` and PKCE.
- What leaves the server: public video links, titles and descriptions (to Gemini and Claude). Nothing about me. To
  Bluesky, only when I press Post: my text and the video's link, title, thumbnail and Tubedash's summary.
