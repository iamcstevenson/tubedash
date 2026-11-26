# Requirements

Written after the first version was built, from what was asked for and decided along the way. Update this before
changing what Tubedash does.

## Problem

I subscribe to many YouTube channels (with YouTube Premium) and want one place to see quickly when they post something
new, with a short summary of each video and the creator's own description, so I can decide what's worth watching.

## Who it's for

Me, in a web browser on my Mac and my phone. Since November 2026 it runs on a small private server instead of the Mac.
The code is published so others can run their own copy; see the README.

## Constraints

- **No extra cost.** No paid APIs or subscriptions beyond what I already have. It shares a server I already pay for, so hosting adds nothing.
- **Private.** Runs on a machine I control (a private server or a Mac), reachable only over my Tailscale network. Not on the public
  internet; a copy that is must have a password (`TUBEDASH_PASSWORD`).
- **No scraping or workarounds** against YouTube's or Google's rules: only public feeds, normal page loads and
  official APIs.

## Must have

| # | Requirement | Status |
|---|---|---|
| M1 | Find new videos from my channels within about 15 minutes of upload | Done (RSS feeds) |
| M2 | A 3–5 line gist of a video, specific (names, numbers, verdict) rather than generic, written when I ask for it so only videos I pick use the Gemini and Claude allowances | Done (Gemini, Claude fallback; on demand since 2026-11-01, `AUTO_SUMMARIZE=on` for automatic) |
| M3 | Show the creator's full description | Done |
| M4 | Responsive web page that works on desktop and phone | Done |
| M5 | Add channels by link or @handle, and import all subscriptions at once | Done (Google Takeout CSV) |
| M6 | Track what I've watched, and what's new since my last visit | Done. Since November 2026, watched videos leave the list (with Undo) and are hidden unless **Show watched** is on |
| M7 | Say where each summary came from, and never invent one when there's nothing to go on | Done |
| M8 | Runs all the time without the Mac: starts at boot and restarts if it stops | Done (systemd on the server, November 2026; launchd on a Mac still works) |

## Nice to have

| # | Requirement | Status |
|---|---|---|
| N1 | Save a video to watch later, and have it show up in the YouTube app and on the TV | Done: Save adds it to my existing **TubeDash** playlist (Watch Later itself can't be changed by apps). All four checks passed on the Mac, 2026-11-01. |
| N2 | Filter by channel, time range, Shorts and watched; search | Done |
| N3 | Phone access away from home | Done (Tailscale, private) |
| N4 | Share a video to my Bluesky accounts when I choose to | Done: live 2026-11-26, a post from each of two accounts and a delete checked on the server |
| N5 | Play a video inside Tubedash, with YouTube one tap away | Done: live 2026-11-26, plays on the Mac and the iPhone |

### N1 in detail

- A Save button on each video adds it to the TubeDash playlist; the card shows it's saved; clicking again removes it
  from the playlist. Saving doesn't mark the video watched. A **Saved only** filter shows saved videos.
- Videos removed from (or added to) the playlist in the YouTube app show correctly after the next check.
- Sign in once; no weekly re-login. Met by publishing the Google app (decisions, 2026-11-19, publishing), confirmed when a
  sign-in lasts past 7 days. Uses the existing playlist and never creates one.
- **Done when:** a saved video appears in the playlist in the YouTube app on the phone within seconds, unsaving
  removes it, a removal in the YouTube app shows in Tubedash after the next check, and a restart stays connected.

### N4 in detail

- A **Share on Bluesky** button on each video opens a compose box pre-filled with the gist, which I edit. It shows a
  character count against Bluesky's 300 and a preview of the link card (thumbnail, title, and Tubedash's summary, or the
  channel's name without one). The creator's description is never posted. Nothing is posted until I press **Post**.
- The post links to the video with a link card. Links and #hashtags I type are clickable.
- The card then shows **✓ On Bluesky** (opens the post) and **Delete post** (removes it from Bluesky). A video can't be
  posted twice by accident: delete the post first.
- Several accounts: a **Post as** menu in the compose box, remembering the last one used. Each video can be posted
  once per account; each post shows on the card with its own Delete.
- Signs in with a Bluesky app password per account from `.env`, never a main password. No new dependency, no cost.
- Only when I press Post: nothing is shared automatically.
- **Done when:** a post made from Tubedash on the server shows on my Bluesky profile with the link card and thumbnail,
  Delete removes it, and a wrong app password gives a clear message.

### N5 in detail

- Clicking a video's title or thumbnail plays it in a large player over the list (full screen on a phone), with the
  title, summary, the creator's description and the card's buttons underneath. Chapter times in the description jump
  the player there. Closing it (✕, Esc or the backdrop) returns to the same place in the list.
- Playing here never marks a video watched; **Mark watched** in the player does, closes it, and the card leaves the list.
- **Open on YouTube** in the player, or a Cmd/Ctrl-click on the title, opens YouTube as before (and marks it watched).
  A video YouTube won't play outside YouTube shows a message and that button instead.
- Uses YouTube's official embedded player. Known limit: in Safari (iPhone and Mac) the player usually isn't signed in
  to YouTube, so Premium may not apply there (ads, no history, no resume). Open on YouTube keeps Premium.
- **Done when:** on the iPhone and the Mac a video plays in Tubedash, a chapter time jumps, Mark watched closes the
  player and removes the card, and a video that can't be embedded offers Open on YouTube.

## Server hosting (November 2026)

### Problem

Tubedash ran on the Mac from an external drive, so it only checked channels while the Mac was on and the drive was plugged in. It now runs on a small private server I already had.

### Must have

| Area | Requirement | Status |
|---|---|---|
| Always on | Checks channels around the clock without the Mac. | Done |
| Private | Reachable only from my devices over Tailscale. Nothing public. | Done |
| Summaries | Gemini only on the server: no Claude Code there. Videos Gemini can't do fail with its reason, and while Gemini is paused for the day, requested summaries wait. | Done (`CLAUDE_FALLBACK=off`) |
| Save to YouTube | Keeps working. A reconnect, now rare, is done from the Mac through an SSH tunnel. | Done |
| Backups | Encrypted nightly copy of the database off the server, with a tested restore. | Done (rclone, encrypted) |
| Companion app | My iPhone companion app reads the export from the server. | Done |

### How we know it works

- With the Mac off for a day, new videos still appear when I open the page.
- The page opens from the Mac and the iPhone at the server's Tailscale address, and not from outside the tailnet.
- Reconnecting YouTube through the tunnel works, and Save adds to the playlist.
- A backup restores with all videos.

## Out of scope

- Downloading videos (YouTube Premium does this).
- Reading or changing my YouTube Watch Later list or watch history (YouTube's API doesn't allow it).
- Recommendations or channels I don't follow.
- Posting to Bluesky automatically, or posting anything other than a video share (threads, images, replies).

## How we'll know it works

- A video posted by a followed channel appears within one polling interval, with a summary within a few minutes.
- Summaries from the video are labeled as such; description-based ones are labeled and don't make up a verdict.
- The page is usable on an iPhone-sized screen.
- If Gemini or Claude hits a limit, the page says so and summaries resume on their own later. On the server (Gemini only), requested summaries wait for Gemini.
