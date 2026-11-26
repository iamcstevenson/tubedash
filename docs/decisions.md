# Decisions

Newest first. Each entry: what we decided, why, and what we gave up.

## 2026-11-26: An optional password, required off this machine

- **Decision:** `TUBEDASH_PASSWORD` adds a sign-in page and a 90-day session cookie in front of everything; scripts can
  use it as a bearer token. Without it nothing changes. Tubedash refuses to start on a non-loopback `HOST` without one.
- **Why:** publishing the code means others may run it somewhere reachable, and the dashboard can manage their YouTube
  playlist and post to their Bluesky. Tailscale alone stays fine for a single person, so it's optional.
- **Considered:** accounts and users (no need: one person per copy); HTTP Basic auth (no sign-out, and browsers handle
  it badly on phones).
- **Gave up:** a lock-out of one address after 8 wrong passwords can also lock out the owner for 15 minutes.

## 2026-11-26: Publish the code; personal setup stays private

- **Decision:** publish Tubedash as a public repository others can run, started from the current code with a **fresh
  history**, and say "issues welcome" rather than recruiting contributors. Tracked files describe a generic setup; the
  maintainer's own server, addresses and companion app live in `private/`, which only the private repository has.
  Backups read their rclone destination from `/etc/tubedash/backup.env` instead of the code.
- **Why:** it does something no tool found does in one place, and it's small and documented enough for others to run.
  A fresh history keeps old personal files and the removed transcript code out of public view.
- **Gave up:** the public repository's history before publishing. Some upkeep answering issues.

## 2026-11-26: Play videos inside Tubedash with YouTube's embedded player

- **Decision:** clicking a video plays it in a large player over the list, with its summary and buttons underneath, using
  YouTube's official IFrame Player API from `www.youtube.com`. **Open on YouTube** is one tap away and replaces the player
  when YouTube won't play a video there. Playing here doesn't mark a video watched; **Mark watched** does. Supersedes
  "playing videos inside Tubedash" being out of scope.
- **Why:** to watch without leaving the list, and jump to chapters from the description.
- **youtube.com, not youtube-nocookie.com:** so a browser signed in to YouTube (Chrome, usually) can use Premium in the
  player. Gave up: YouTube may set its cookies when a video plays.
- **Gave up:** Premium in Safari's player (it blocks YouTube's sign-in inside other sites), so ads can play and the
  video isn't added to YouTube history; Open on YouTube is the way round it. Videos whose creators block embedding.
- **Not checked from the cloud:** YouTube refused to play any video in the cloud test browser (error 150, even for its
  own sample), so real playback is checked on the iPhone and Mac.
- **Privacy policy:** its cookies section now mentions YouTube's player (iamcstevenson.github.io, 2026-11-26).

## 2026-11-26: Watched videos leave the list

- **Decision:** marking a video watched folds its card away and the next one moves up into its place, with **Undo**. An
  opened video's card goes when I come back to the Tubedash tab, not while I'm away. Watched videos are hidden unless
  **Show watched** is ticked (replacing "Unwatched only"); with it ticked they stay, dimmed, as before.
- **Why:** the list is a to-do list: what's left should be what I haven't dealt with, and my place shouldn't jump.
- **Gave up:** seeing watched videos at a glance (one tick away). The old "Unwatched only" setting isn't carried over;
  everyone starts with watched videos hidden.

## 2026-11-26: Share videos to Bluesky with an app password, editable before posting

- **Decision:** a **Share on Bluesky** button on each video opens a compose box pre-filled with the gist, editable,
  with a link card for the video carrying Tubedash's summary, not the creator's description. Nothing posts until I press Post. Tubedash remembers the post so the card shows it and
  can delete it, and won't post the same video twice to one account. It signs in with a Bluesky **app password** per
  account in `.env`, through Bluesky's official API with plain `fetch`.
- **Several accounts:** numbered settings (`BLUESKY_HANDLE_2` …), so a single account stays two lines and adding one
  doesn't change the first. A **Post as** menu picks the account; posts are kept per account in `bsky_posts`. Gave up:
  posting to several accounts in one go (each is a separate, deliberate post).
- **Why:** sharing what I watch without copying links between apps. An app password is revocable on its own, can't
  change the account, and needs no public page or callback.
- **Considered:** Bluesky's OAuth (needs a public client-metadata page and DPoP keys, and the same loopback limits as the
  YouTube sign-in); the `@atproto/api` library (a large dependency for four calls); one-click posting with a fixed
  template (no chance to fix the text before it's public).
- **Gave up:** the gist usually runs past Bluesky's 300 characters, so most shares need trimming. Anyone who can open the
  dashboard can post as me, so it must stay on the tailnet.
- **Before it goes live:** the public privacy policy (iamcstevenson.github.io, `tubedash/`) has to say that video details are
  shared to Bluesky when I choose.

## 2026-11-19: Publish the Google app (unverified) with a GitHub Pages site

- **Decision:** move the Google Cloud app from Testing to **In production**, without submitting it for Google's review.
  Its home page, privacy policy and terms are on a new public site, https://iamcstevenson.github.io/tubedash/ (repo
  iamcstevenson/iamcstevenson.github.io), verified as mine in Google Search Console. Supersedes "Google app stays in
  Testing" below.
- **Why:** Google ends Testing sign-ins after 7 days, and on the server each reconnect needs the SSH tunnel. Google's
  7-day limit applies to apps in Testing. A published, unverified app with a sensitive scope is allowed: it shows the
  "hasn't verified this app" warning and is capped at 100 users for the project's lifetime, both fine for one user.
- **Considered:** a Mac watcher that opens the reconnect page when the sign-in lapses (still a weekly sign-in); Google's
  full verification (needs a demo video and review, for an app nobody else uses); a custom domain (costs money, and
  only needed if Google won't accept the github.io site).
- **Gave up:** nothing in use. The site is public, so it says only what Tubedash does, not where it runs.
- **Risk:** one report says an unverified production app's tokens still expired weekly. Confirmed or not by checking
  that a sign-in made after publishing lasts past 7 days.

## 2026-11-19: Run on a private server, Gemini only, weekly reconnect through SSH

- **Decision:** Tubedash moves off the Mac onto a small cloud server I already run for another project: its own
  system user and systemd service, served on the tailnet at `:8443`, with nightly encrypted backups (`deploy/`).
  On the server it summarizes with **Gemini only** (`CLAUDE_FALLBACK=off`). Supersedes "Run locally on the Mac" below.
- **Why:** the Mac was short on space, and Tubedash only checked channels while the Mac was on with its external drive plugged in.
  Sharing the server costs nothing extra (Tubedash uses about 115 MB of memory and a 5 MB database).
- **Gemini only:** Claude on the server would mean installing Claude Code there and storing a long-lived sign-in token for
  my Claude plan. With summaries on demand, Gemini's free allowance is plenty, so the fallback isn't worth a stored token.
  Gave up: summaries of videos Gemini can't open; those now fail with Gemini's reason.
- **YouTube sign-in:** Google only returns the sign-in to `127.0.0.1`, and the app stays in Testing (weekly expiry). Each
  week I open an SSH tunnel from the Mac so `127.0.0.1:4749` reaches the server, then click Reconnect. Gave up: a one-click
  reconnect from the phone.
- **Code access:** the repository was private then, so `setup.sh` gives the server its own **read-only deploy key**
  (`/etc/tubedash/deploy_key`); a public repository needs none.

## 2026-11-01: Summaries on demand, not automatic

- **Decision:** new videos still arrive every 15 minutes, but a summary is only written when I click **Summarize**.
  `AUTO_SUMMARIZE=on` brings back automatic summaries.
- **Why:** to spend less of the Gemini free allowance and the Claude plan. Checking feeds is free; summaries are
  what cost, so only the videos I pick should use them.
- **Considered:** making the 15-minute check manual. Rejected: it saves nothing (each new video is summarized once
  either way) and means waiting for summaries after every check.
- **Gave up:** gists waiting for me when I open the page; now it's a click and 10–30 seconds per video.

## 2026-11-08: Google app stays in Testing; weekly reconnect accepted for now (replaced 2026-11-19)

- **Decision:** keep the Google Cloud app in **Testing**, with my account as its only test user. Supersedes "publish
  to production" below.
- **Why:** Google now only publishes an app with a home page and privacy policy on an authorized domain. A personal
  tool doesn't have those, and adding them means a public site.
- **Gave up:** sign-in lasting; Google ends it every 7 days and Tubedash asks to reconnect on the Mac.
- **Revisit:** a small public page (e.g. a separate `iamcstevenson.github.io` repo) would allow publishing. Needs a go-ahead,
  as it's public.

## 2026-11-08: Tests in the repo; the sync export is a contract

- **Decision:** `npm test` runs `tests/` (Node's built-in runner, no new dependencies) against a throwaway database and
  simulated Google and Claude. `/api/sync/export` is documented as an interface and pinned by a test.
- **Why:** the first Save-to-YouTube tests only lived in a cloud session's temp folder; and my iPhone companion app reads the
  export, so an unannounced change would break it silently.

## 2026-11-01: Saving to YouTube: existing playlist, one library, app in production

- **Use my existing "TubeDash" playlist**, found by name, and never create one. Unsave removes the video from it.
- **Only `google-auth-library`** (Google's official sign-in library). The four YouTube calls are plain web requests
  through it, so `@googleapis/youtube` would add a dependency for very little.
- **Publish the Google Cloud app to production** (unverified): a one-time "Google hasn't verified this app" warning,
  instead of Testing mode's sign-in that expires every 7 days. *Not possible in the end: see 2026-11-08 above.*
- **Sync from the playlist every 15 minutes** (about 100 quota units a day), so changes in the YouTube app show up.

## 2026-11-01: Save videos to a YouTube playlist, not Watch Later

- **Decision:** a Save button adds the video to a regular YouTube playlist of mine through the official YouTube Data
  API.
- **Why:** since 2016 YouTube's API only returns a placeholder for Watch Later, so no app can add to it. A playlist
  shows up in the YouTube app and on the TV, which a Tubedash-only list wouldn't.
- **Gave up:** zero-install (needs `npm install`), and it needs a one-time Google Cloud project and sign-in.
  About 200 saves a day on the free quota.
- **Looked at first:** YT Zero, youtube-digest, Condensit, YouTubeTLDR and Watch Later browser extensions. None covers
  this; `@google-cloud/local-auth` is deprecated.

## 2026-10-31: Gemini summarizes from the video, Claude from the description

- **Decision:** send each video's link to Gemini (official YouTube URL support, free tier); fall back to Claude with
  the title and description.
- **Why:** YouTube now refuses automated transcript requests even from a home connection, and the transcript code
  worked by posing as YouTube's Android app, which counts as getting around their bot check. It was removed.
- **Gave up:** summaries by Claude for most videos; dependence on a Google preview feature whose limits may change.
- **Lesson:** a ten-minute feasibility check on transcripts before building would have caught this.

## 2026-10-31: Claude (Sonnet) rather than a free local model

- **Decision:** Claude writes summaries through Claude Code on my existing plan; Sonnet by default.
- **Why:** in a side-by-side test of five videos, Sonnet made no mistakes and always included the verdict and key
  numbers; Haiku made one mistake; local Gemma 3 12B was vague; Qwen 3 8B got two facts wrong.
  See [archive/summary-comparison.md](archive/summary-comparison.md).
- **Gave up:** some Claude plan usage (Haiku is the lighter option).

## 2026-10-31: Run locally on the Mac (replaced 2026-11-19)

- **Decision:** a Node server on 127.0.0.1 with a launchd service, Tailscale for the phone.
- **Why:** zero cost and private. GitHub Pages would have made the page and channel list
  public; Cloudflare Pages + Access was free but adds hosting to manage.
- **Gave up:** updates only while the Mac is awake.

## 2026-10-31: RSS feeds to find new videos

- **Decision:** poll each channel's public RSS feed every 15 minutes.
- **Why:** free, no API key or Google sign-in, includes the description.
- **Gave up:** no video length, and only the 15 newest uploads per channel.

## 2026-10-31: Keep it outside iCloud Drive

- **Decision:** on a Mac, keep the Tubedash folder (and its `data/` database) out of iCloud Drive, e.g. in `~/Developer`.
- **Why:** iCloud syncing a live SQLite database can corrupt it, and iCloud can offload files. Remote Control also
  can't reach folders inside `~/Library`, where iCloud Drive lives.
