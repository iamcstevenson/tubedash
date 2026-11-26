# Tubedash

A free, self-hosted dashboard that shows new videos from the YouTube channels you follow, with a short summary of each one. It runs on your own computer, and your data stays there.

![Tubedash showing new videos with their summaries, filters, and the channel list](docs/screenshots/dashboard.png)

<p>
  <img src="docs/screenshots/phone.png" alt="Tubedash on a phone, in dark mode" width="260">
  <img src="docs/screenshots/share.png" alt="Sharing a video to Bluesky, with the post text and a preview of its link card" width="520">
</p>

<sub>Screenshots use made-up channels and videos.</sub>

**What it does**

- **New videos:** checks your channels every 15 minutes and lists new uploads newest first, with the thumbnail and the creator's full description.
- **Summaries on demand:** click **Summarize** on any video for a 3 to 5 line gist. Google's Gemini watches the video itself, on its free tier. When it can't, Claude writes the gist from the title and description through your own Claude subscription. Nothing costs extra, and only the videos you pick use your allowances. (Set `AUTO_SUMMARIZE=on` to summarize every new video automatically.)
- **Watched tracking:** unwatched counts per channel, a "New" label for anything that arrived since your last visit, and Mark watched, which takes the video out of the list.
- **Filters:** one channel or all of them, the last 24 hours, 7 days, 30 days or everything, with or without watched videos and Shorts, and a search across titles, summaries and descriptions.
- **Save to YouTube:** a Save button adds a video to your own YouTube playlist (e.g. "TubeDash"), so it's waiting in the YouTube app and on your TV. Optional.
- **Plays videos in place:** a video plays in Tubedash with its summary underneath, or opens on YouTube with one tap.
- **Share to Bluesky:** post a video with its summary to one of your Bluesky accounts, when you choose. Optional.
- **Works on your phone** through Tailscale (free and private).

Developed for macOS. It should work anywhere Node.js runs, but the background service below is macOS only.

## Setup

1. Install [Node.js](https://nodejs.org) 23.6 or newer (`node --version` to check).
2. Install [Claude Code](https://code.claude.com/docs/en/setup) and sign in once with your Claude account by running `claude` in Terminal.
3. Get a free Gemini API key at [Google AI Studio](https://aistudio.google.com/apikey) (sign in with your Google account and click **Create API key**). Without one, every summary comes from the description, which is often thin.
4. Download this repository. In its folder, create your settings file and put the key in it:

   ```bash
   cp .env.example .env
   ```

   Open `.env`, remove the `#` in front of `GEMINI_API_KEY=` and paste your key after the `=`.
5. Install the one library Tubedash uses (Google's official sign-in library, for saving to YouTube), then start it:

   ```bash
   npm install
   ```

   ```bash
   npm start
   ```

6. Open http://127.0.0.1:4749
7. Add channels on the left by pasting a channel link or @handle, or import all your subscriptions at once (below).

To change any other setting, edit `.env` and restart. After updating the code with `git pull`, run `npm install` again in case the library changed.

### Import all your subscriptions

1. Go to [Google Takeout](https://takeout.google.com/), click **Deselect all**, then tick only **YouTube and YouTube Music**.
2. Click **All YouTube data included**, choose only **subscriptions**, and export.
3. Unzip the download. In Tubedash, open **Import your subscriptions** and pick `subscriptions.csv`.

Videos arrive with a **Summarize** button. If you set `AUTO_SUMMARIZE=on`, new videos are summarized as soon as they're found instead; then, when you add a channel, only its videos from the last 7 days are summarized straight away (`BACKFILL_DAYS`), so importing a hundred channels doesn't use up your free Gemini allowance and Claude plan in one go.

## How summaries work

When you click **Summarize**, Tubedash sends the video's link to **Gemini**, which watches the public video (picture and sound) and writes a 3 to 5 line gist. This uses Google's official support for YouTube links in the Gemini API, so nothing is scraped or downloaded.

When Gemini can't do it, **Claude** writes the gist from the title and the creator's description instead, and the page says so under the summary. That happens when:

- **No Gemini key** is set in `.env`.
- **Gemini's free allowance is used up.** The free tier covers up to 8 hours of YouTube video a day (Google's limit, which may change while the feature is in preview). Tubedash switches to Claude until midnight Pacific time, when the allowance resets.
- **Gemini can't open a video.** Brand-new uploads sometimes aren't ready yet, so Tubedash retries every 30 minutes for up to 6 hours before using the description.

Description-based summaries are only as good as the description: creators who write a paragraph get a useful gist, and creators who write one line get a short one. If there's almost nothing to go on, the video shows **Try again** instead of a made-up summary.

- **Claude usage:** Claude Code runs in a bare, one-off mode (no tools, plugins or saved conversation), and a description summary is a small request. It counts against your Claude plan like any other Claude Code use. If you hit a limit, Tubedash pauses Claude, says so on the page, and carries on later.
- **Models:** Gemini uses `gemini-3.5-flash` (change it with `GEMINI_MODEL`). Claude uses Sonnet, the most accurate in [side-by-side tests](docs/archive/summary-comparison.md); `CLAUDE_MODEL=haiku` uses less of your plan.
- **Redo summary** on any video writes it again, trying Gemini first.
- **Gemini only:** `CLAUDE_FALLBACK=off` in `.env` turns the Claude fallback off (see Running on a server).

## Save to YouTube (optional)

YouTube doesn't let apps add to your Watch Later list (it's been closed to apps since 2016), so Tubedash saves to a regular playlist of yours instead. It shows up in the YouTube app and on your TV like any other playlist.

**1. Create the playlist** in YouTube if you haven't already. Tubedash looks for one named **TubeDash** (change it with `YOUTUBE_PLAYLIST` in `.env`) and never creates one itself.

**2. Set up a Google Cloud project (one time, about 15 minutes, free).** This gives Tubedash permission to use the YouTube API for your account only.

1. Go to the [Google Cloud console](https://console.cloud.google.com/), sign in with the Google account that owns your YouTube channel, and create a project (e.g. "Tubedash").
2. In **APIs & Services → Library**, find **YouTube Data API v3** and click **Enable**.
3. In **Google Auth Platform** (older name: **OAuth consent screen**), click **Get started** and set it up as **External**, with app name **Tubedash** and your email for the contact addresses.
4. Under **Audience → Test users**, click **Add users** and add the Google account that owns your YouTube channel. While the app is in **Testing**, Google ends the sign-in every 7 days, so you reconnect once a week. To stop that, publish the app (**Audience → Publish app**). Google requires a home page, privacy policy and terms on a domain you've verified in Google Search Console. A free GitHub Pages site works; the maintainer's, at https://iamcstevenson.github.io/tubedash/, is an example, but yours has to describe your own copy. A published app that Google hasn't reviewed still shows the "hasn't verified this app" warning and is limited to 100 users, which is fine for a personal tool.
5. In **Clients** (older: **APIs & Services → Credentials**), create an **OAuth client** of type **Desktop app**. A "Web application" client won't work.
6. Copy its **Client ID** and **Client secret** into `.env`. If you downloaded the `client_secret_….json` file, move it out of the Tubedash folder afterwards (git ignores it, but it holds the secret):

   ```
   GOOGLE_CLIENT_ID=1234-abc.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=GOCSPX-...
   ```

**3. Restart Tubedash.** A **Save to YouTube** box appears under the channel list.

**4. Connect, on the Mac.** Click **Connect YouTube** at http://127.0.0.1:4749 on the Mac itself (Google only sends the sign-in back to the computer Tubedash runs on). Pick the account, or the **brand account** channel, that owns the playlist. Google shows **"Google hasn't verified this app"**: click **Continue** (or **Advanced → Go to Tubedash**). That warning only means Google hasn't reviewed an app you made yourself. Allow access, and you're back in Tubedash, connected.

After that, **Save** and **✓ Saved** work from any device, including your phone. Clicking **✓ Saved** removes the video from the playlist again. **Saved only** shows what's in the playlist. Every 15 minutes Tubedash rereads the playlist, so videos you remove (or add) in the YouTube app show up correctly.

- **Limits:** Google's free YouTube API allowance covers about 200 saves or removals a day. If you reach it, Save says so until midnight Pacific time.
- **Permission:** the narrowest YouTube permission that can add to a playlist is "manage your YouTube account", so that's what Google asks for. Tubedash only reads your playlists and adds or removes videos in the TubeDash one.
- **Disconnect** in the Save to YouTube box removes Tubedash's access. You can also remove it any time at [myaccount.google.com/permissions](https://myaccount.google.com/permissions).

## Share on Bluesky (optional)

A **Share on Bluesky** button on each video opens a box with the video's gist filled in, a character count (Bluesky allows 300) and a preview of the link card: the video's thumbnail, title and Tubedash's summary (or the channel's name if there's no summary yet). The creator's description is never posted. Trim or rewrite the text, add #hashtags or links (they become clickable), or clear it and just share the card. Nothing is posted until you press **Post**.

Once it's posted, the card shows **✓ On Bluesky**, which opens the post, and **Delete post**, which removes it from Bluesky. A video can only be posted once to each account until you delete its post there.

**Several accounts:** with more than one account set up, the box has a **Post as** menu (it remembers the last one you used). Each account's post shows on the card as **✓ @handle** with its own **Delete post**, and **Share on Bluesky** stays until every account has posted the video.

**Set it up (about two minutes):**

1. In Bluesky, go to **Settings → Privacy and security → App passwords** and add one named "Tubedash". Leave **Allow access to your direct messages** off. An app password can post and delete for you but can't change your password or account settings, and you can revoke it there at any time.
2. Add it to `.env` with your handle, then restart Tubedash:

   ```
   BLUESKY_HANDLE=yourname.bsky.social
   BLUESKY_APP_PASSWORD=abcd-efgh-ijkl-mnop
   ```

3. For each further account, make an app password **in that account** (an app password only works for the account it was made in) and add it with `_2`, `_3` and so on, up to `_10`:

   ```
   BLUESKY_HANDLE_2=otheraccount.bsky.social
   BLUESKY_APP_PASSWORD_2=qrst-uvwx-yzab-cdef
   ```

A **Share on Bluesky** box under the channel list lists the accounts it can post as, and any problem signing in to one. An account hosted somewhere other than Bluesky can set `BLUESKY_SERVICE` (or `BLUESKY_SERVICE_2` …) to its server's address. If you remove an account from `.env`, Tubedash can no longer delete its posts; delete them in Bluesky.

## Privacy and security

- **Your data stays on your computer.** Channels, videos and summaries are stored in `data/tubedash.db`. Tubedash only talks to YouTube's public pages and feeds, to Gemini, and to Claude through Claude Code. There's no analytics or outside server.
- **What Gemini sees:** the public video's link, title and description. Nothing about you. Google may use free-tier requests to improve its products; see Google's Gemini API terms.
- **Your Gemini key** is stored unencrypted in `.env`, which `.gitignore` keeps out of git. You can delete or replace it in AI Studio at any time.
- **YouTube access is only for saving,** and only if you connect it. The sign-in token is stored in `data/tubedash.db` on your Mac, never in git; anyone with that file could manage your YouTube account, so keep it private, and use **Disconnect** if the Mac changes hands. Tubedash never sees your watch history. Opening a video sends you to YouTube as usual, where you're signed in with Premium.
- **Bluesky only gets what you post,** when you press Post: your text, and the video's link, title, thumbnail and Tubedash's summary for the link card. The app password lives in `.env`; revoke it in Bluesky's settings if it ever leaks. Anyone who can open the dashboard can post as you, so keep it private, with a password if anyone else can reach it (below).
- **Password (optional):** by default the dashboard has no login. It only listens on your own computer (`127.0.0.1`) and refuses requests addressed to any other host name, and Tailscale keeps phone access private. Anyone who can open the page can act as you (save to your playlist, post to Bluesky), so if anyone else can reach it, set `TUBEDASH_PASSWORD=` in `.env` and restart: every device then signs in once (it lasts 90 days, or until you change the password), and **Sign out** appears at the top. Tubedash won't start with `HOST` set to anything but `127.0.0.1` unless a password is set. Don't put it on the public internet even then; use Tailscale. Scripts reading `/api/sync/export` can send the password as `Authorization: Bearer <password>`.

## Run it in the background (macOS)

This has macOS start Tubedash when you log in and restart it within about 10 seconds if it stops, so no Terminal window needs to stay open.

Keep Tubedash on your internal disk: external drives can power down while the Mac sleeps, which stops it. Then, from the Tubedash folder:

```bash
sed -e "s#__NODE__#$(command -v node)#" -e "s#__TUBEDASH_DIR__#$PWD#" -e "s#__PATH__#$PATH#" -e "s#__HOME__#$HOME#g" launchd/com.tubedash.dashboard.plist.example > ~/Library/LaunchAgents/com.tubedash.dashboard.plist
```

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.tubedash.dashboard.plist
```

Its log is `~/Library/Logs/Tubedash.log`. Don't also run `npm start` while the service is running, because both would use port 4749.

Restart it, for example after changing `.env` or updating the code:

```bash
launchctl kickstart -k gui/$(id -u)/com.tubedash.dashboard
```

Stop it until the next login:

```bash
launchctl bootout gui/$(id -u)/com.tubedash.dashboard
```

To remove it completely, run the stop command, then delete `~/Library/LaunchAgents/com.tubedash.dashboard.plist`.

Your Mac needs to be awake for Tubedash to find new videos. After sleep it catches up on each channel's 15 most recent uploads, which is all YouTube's feeds go back.

## Using it

- **Play a video** by clicking its title or thumbnail. It plays in Tubedash, with the summary, the description and the usual buttons underneath; chapter times in the description jump to that point. Close it with ✕ or Esc. Playing here doesn't mark it watched: use **Mark watched** in the player.
- **Open on YouTube** (in the player), or Cmd/Ctrl-click on a title, opens the video on YouTube instead and marks it watched; its card leaves the list when you come back to Tubedash. Use it for Premium: in Safari the player in Tubedash usually isn't signed in to YouTube, so ads can play and the video won't go in your YouTube history. Videos whose creators don't allow playing outside YouTube offer this button instead of playing.
- **Mark watched** folds the card away and the next video moves up into its place. **Undo** in the message at the bottom brings it back.
- **Show watched** (next to the filters) lists watched videos too, dimmed, with **Mark unwatched**. Without it, watched videos are hidden.
- **Click a channel name**, on the left or on a video, to show only that channel. Unwatched counts are in red.
- **Creator's description** shows the full description, with links and clickable chapter times that start the video at that point.
- **Save** adds a video to your YouTube playlist, and **✓ Saved** removes it (see Save to YouTube above).
- **Mark all watched** clears everything in the current view: all channels, or just the one you've picked.
- **↻** checks every channel now, instead of waiting for the next 15-minute check.
- A banner appears when new videos arrive while the page is open. Summaries fill in on their own.
- The theme button at the top right cycles Auto, Light and Dark.
- To remove a channel, hover over it on the left and click **✕**. Its videos and summaries are deleted too.

## Phone access with Tailscale (free)

Keep `HOST=127.0.0.1`, install Tailscale on your computer and your phone, then run:

```bash
tailscale serve --bg --https=8443 4749
```

Port 8443 leaves Tailscale's default port free for anything else you serve. Add your computer's Tailscale name to `.env`, for example `ALLOWED_HOSTS=my-mac.tailnet-name.ts.net`, restart Tubedash, and open `https://my-mac.tailnet-name.ts.net:8443` on your phone.

## Running on a server

A Mac only checks channels while it's awake. To have Tubedash run around the clock, put it on a small Linux server reachable over Tailscale. `deploy/` has what that needs, for Ubuntu 24.04:

1. On the server, as root, with Tailscale already set up:

   ```bash
   git clone https://github.com/<you>/<your-fork>.git /tmp/tubedash-setup && REPO=https://github.com/<you>/<your-fork>.git /tmp/tubedash-setup/deploy/setup.sh
   ```

   It installs Node, creates a `tubedash` system user, puts the code in `/opt/tubedash` and installs the service and a nightly backup timer. For a private fork, use its `git@github.com:…` address: `setup.sh` then prints a deploy key to add to the repository.
2. Create `/opt/tubedash/.env` (owner `tubedash`, mode 600) from `.env.example`, adding `DB_PATH=/var/lib/tubedash/tubedash.db`, `ALLOWED_HOSTS=<the server's Tailscale name>` and, since Claude Code usually isn't installed on a server, `CLAUDE_FALLBACK=off`. Then `systemctl start tubedash`.
3. Serve it to your devices: `tailscale serve --bg --https=8443 4749`, then open `https://<server>.<tailnet>.ts.net:8443`.
4. **Backups:** set up an encrypted rclone remote for root (`rclone config`, e.g. a crypt remote over Cloudflare R2), then put `REMOTE=<remote>:tubedash` in `/etc/tubedash/backup.env` (root, mode 600). `deploy/backup.sh` runs nightly and keeps 14 days; `deploy/restore.sh` brings one back for checking.
5. **Updates:** `/opt/tubedash/deploy/deploy.sh` as root pulls the latest code and restarts.

Two things differ from a Mac:

- **Summaries are Gemini only** with `CLAUDE_FALLBACK=off`. A video Gemini can't open shows Gemini's reason instead of a description-based gist, and while Gemini's daily allowance is used up, summaries you ask for wait until it resets.
- **Connecting YouTube** goes through your computer, because Google only sends the sign-in back to `127.0.0.1`. Open an SSH tunnel to the server and use Tubedash through it:

  ```bash
  ssh -f -o ExitOnForwardFailure=yes -L 4749:127.0.0.1:4749 <server> sleep 600 && open http://127.0.0.1:4749
  ```

  Click **Connect YouTube** there and sign in as usual. The tunnel closes by itself after 10 minutes. With your Google app published, this is only needed again if you remove Tubedash's access.

## Troubleshooting

- **The page won't load:** check that Tubedash is running. If you use the background service, look in `~/Library/Logs/Tubedash.log`.
- **"Can't find the claude command":** the background service can't see Claude Code. Run `which claude` in Terminal and put the result in `.env` as `CLAUDE_BIN=...`, then restart. Or reinstall the service with the commands above, which copy your Terminal's PATH.
- **"Claude Code isn't signed in":** run `claude` once in Terminal and sign in.
- **"Can't find a playlist named TubeDash":** create it in YouTube (or fix `YOUTUBE_PLAYLIST` in `.env`), then click **↻ Refresh** in the Save to YouTube box.
- **"YouTube access was revoked or expired":** click **Reconnect YouTube** on the Mac (on the server, use the tunnel command under Running on a server). Expected once a week while the Google Cloud app is in **Testing** (step 2.4 above); rare once it's published.
- **Connected, but no Save buttons:** the box shows why. Usually you signed in as your personal account while the playlist belongs to a brand-account channel: **Disconnect**, then connect again and pick the channel.
- **"The YouTube Data API isn't turned on":** enable it in your Google Cloud project (step 2.2 above).
- **"Bluesky refused the handle or app password":** check `BLUESKY_HANDLE` (without the @) and `BLUESKY_APP_PASSWORD` in `.env`, or make a new app password, then restart.
- **No Share on Bluesky buttons, or an account missing from the menu:** each account needs both its handle and app password in `.env` with the same number, and Tubedash restarted.
- **"Gemini didn't accept the API key":** check `GEMINI_API_KEY` in `.env` (no quotes or spaces), then restart.
- **Every summary says it's from the description:** look at the notice at the top of the page. Gemini is either missing a key, paused for the day, or rejecting the key.
- **A channel shows ⚠:** its feed couldn't be read. Hover for the reason; it's usually temporary. If the channel was deleted, remove it.
- **`EADDRINUSE` in the log:** the port is taken, usually by another copy of Tubedash. Stop it first, or change `PORT` in `.env`.

## Project docs

What Tubedash must do, how it's built and why: [requirements](docs/requirements.md), [architecture](docs/architecture.md) and [decisions](docs/decisions.md).

## Tests

```bash
npm test
```

Runs every test in `tests/` with Node's built-in test runner, in a few seconds. The tests use a throwaway database and simulated Google, Bluesky and Claude, so they never touch your data, your YouTube or Bluesky account, or your Claude plan. `tests/sync-export.test.ts` guards the read-only export that companion apps read (see Interfaces in the architecture doc).

## Contributing

Issues are welcome: bugs, setup problems, and ideas. Tubedash is a personal project kept deliberately small (one dependency, no build step), so please open an issue to talk about a change before sending a pull request. Run `npm test` before you do; tests must never reach the network or a real account.

## License

MIT. See [LICENSE](LICENSE). This is an independent project, not affiliated with YouTube or Google.
