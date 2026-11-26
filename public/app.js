'use strict'

const $ = (s, el = document) => el.querySelector(s)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const safeGet = (k) => { try { return localStorage.getItem(k) } catch { return null } }
const safeSet = (k, v) => { try { localStorage.setItem(k, v) } catch {} }

async function api(path, body) {
  const res = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const json = await res.json().catch(() => ({}))
  // Signed out (password on, session ended): go to the sign-in page and come back here
  if (res.status === 401 && json.signIn) location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`)
  return json
}

// Videos first seen after your previous visit get a "New" label for this visit
const prevVisit = Number(safeGet('lastVisit')) || Date.now()
safeSet('lastVisit', String(Date.now()))

const state = {
  channel: null,
  days: Number(safeGet('days') ?? 7),
  // Watched videos are hidden unless this is on
  showWatched: safeGet('showWatched') === '1',
  shorts: safeGet('shorts') !== '0',
  savedOnly: false,
  q: '',
  videos: [],
  hasMore: false,
  channels: [],
  status: null,
}

// ---------- formatting ----------

function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  const d = Math.floor(s / 86400)
  if (d < 30) return `${d} day${d === 1 ? '' : 's'} ago`
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d > 300 ? 'numeric' : undefined })
}

const videoUrl = (v, t) => (v.is_short && !t ? `https://www.youtube.com/shorts/${v.id}` : `https://www.youtube.com/watch?v=${v.id}${t ? `&t=${t}s` : ''}`)

// Links URLs, and turns chapter times (2:15, 1:02:30) into links that start the video there
function richDescription(v) {
  return esc(v.description)
    .replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`)
    .replace(/(^|\s|\()((?:\d{1,2}:)?\d{1,2}:\d{2})(?=\s|\)|$)/gm, (m, pre, t) => {
      const secs = t.split(':').reduce((a, n) => a * 60 + Number(n), 0)
      return `${pre}<a href="${videoUrl(v, secs)}" target="_blank" rel="noopener noreferrer" data-t="${secs}">${t}</a>`
    })
}

// ---------- cards ----------

function summaryHtml(v) {
  if (v.summary) {
    const lines = v.summary.split('\n').map((l) => `<p>${esc(l)}</p>`).join('')
    const by = /gemini/i.test(v.summary_model ?? '') ? 'Gemini' : 'Claude'
    const src = v.summary_source === 'description'
      ? `<div class="src desc">From the title and description by ${by}: the video itself couldn’t be summarized.</div>`
      : `<div class="src">Summarized from the video by ${by}.</div>`
    return `<div class="summary">${lines}${src}</div>`
  }
  switch (v.summary_status) {
    case 'queued':
      return '<div class="pending">Summary on its way…</div>'
    case 'working':
      return '<div class="pending">Summarizing now…</div>'
    case 'waiting':
      return `<div class="pending">${esc(v.summary_error || 'Waiting to try again')}</div>`
    case 'manual':
      return '<div class="pending"><button class="link-btn" data-act="summarize">Summarize</button></div>'
    case 'failed':
      return `<div class="pending err">Couldn’t summarize: ${esc(v.summary_error || 'unknown error')} <button class="link-btn" data-act="summarize">Try again</button></div>`
    default:
      return ''
  }
}

function cardHtml(v) {
  const isNew = v.first_seen_ms > prevVisit && !v.watched
  const tag = v.is_short ? '<span class="tag">Short</span>' : ''
  return `
    <a class="thumb" href="${videoUrl(v)}" target="_blank" rel="noopener noreferrer" data-act="open" tabindex="-1" aria-hidden="true">
      <img src="https://i.ytimg.com/vi/${esc(v.id)}/mqdefault.jpg" alt="" loading="lazy">
      ${tag}
    </a>
    <div class="body">
      <a class="title" href="${videoUrl(v)}" target="_blank" rel="noopener noreferrer" data-act="open">${esc(v.title)}</a>
      <div class="meta">
        <button class="ch" data-act="channel" title="Show only this channel">${esc(v.channel)}</button>
        <span title="${esc(new Date(v.published_ms).toLocaleString())}">${ago(v.published_ms)}</span>
        ${isNew ? '<span class="new-dot">New</span>' : ''}
      </div>
      ${summaryHtml(v)}
      ${v.description.trim() ? `<details class="desc"><summary>Creator’s description</summary><div class="text">${richDescription(v)}</div></details>` : ''}
      ${actionsHtml(v)}
    </div>`
}

// The buttons under a video, on its card and in the player
function actionsHtml(v, inPlayer = false) {
  return `<div class="actions">
        ${canSave() ? `<button class="link-btn${v.saved ? ' saved' : ''}" data-act="save" title="${v.saved ? 'In your ' + esc(state.status.youtube.playlist.title) + ' playlist. Click to remove it.' : 'Add to your ' + esc(state.status?.youtube?.playlist?.title ?? '') + ' playlist on YouTube'}">${v.saved ? '✓ Saved' : 'Save'}</button>` : ''}
        ${canShare() ? bskyActions(v) : ''}
        <button class="link-btn" data-act="watched">${v.watched ? 'Mark unwatched' : 'Mark watched'}</button>
        ${inPlayer ? `<a class="link-btn" href="${videoUrl(v)}" target="_blank" rel="noopener noreferrer" data-act="youtube" title="Watch on YouTube, signed in with Premium">Open on YouTube ↗</a>` : ''}
        ${v.summary ? '<button class="link-btn" data-act="summarize" title="Write the summary again">Redo summary</button>' : ''}
      </div>`
}

function renderCard(v, existing) {
  const el = existing ?? document.createElement('article')
  const open = existing?.querySelector('details.desc')?.open
  el.className = `card${v.watched ? ' watched' : ''}`
  el.dataset.id = v.id
  el.innerHTML = cardHtml(v)
  if (open) el.querySelector('details.desc').open = true
  el._sig = JSON.stringify(v)
  return el
}

function renderList() {
  const list = $('#list')
  list.replaceChildren(...state.videos.map((v) => renderCard(v)))
  $('#more').hidden = !state.hasMore
  renderEmpty()
  renderViewTitle()
}

function renderEmpty() {
  const empty = $('#empty')
  if (state.videos.length) empty.hidden = true
  else {
    empty.hidden = false
    empty.innerHTML = !state.channels.length
      ? '<b>No channels yet.</b><br>Add one on the left with its link or @handle, or import all your subscriptions from Google Takeout.'
      : state.savedOnly
        ? 'No saved videos here. Saved videos show up after the next check, or press ↻ in the YouTube box.'
      : state.q || state.days || !state.shorts
        ? `Nothing ${state.showWatched ? '' : 'unwatched '}matches these filters. Try a longer time range or clear the search${state.showWatched ? '' : ', or tick Show watched'}.`
      : !state.showWatched && state.hasMore === false && state.channels.length
        ? '<b>You’re all caught up.</b><br>Tick Show watched to see videos you’ve watched.'
        : 'No videos yet. They appear after the next check.'
  }
}

function renderViewTitle() {
  const ch = state.channels.find((c) => c.id === state.channel)
  const unwatched = ch ? ch.unwatched || 0 : state.channels.reduce((n, c) => n + (c.unwatched || 0), 0)
  $('#viewTitle').innerHTML = (ch
    ? `<b>${esc(ch.title)}</b> · <button class="link-btn" id="allCh">All channels</button>${ch.error ? ` · <span class="pending err">Feed problem: ${esc(ch.error)}</span>` : ''}`
    : '<b>All channels</b>') + ` · ${unwatched} unwatched`
  $('#allCh')?.addEventListener('click', () => pickChannel(null))
  $('#markAll').hidden = !unwatched
}

// ---------- loading ----------

function query(extra = {}) {
  const p = new URLSearchParams()
  if (state.channel) p.set('channel', state.channel)
  if (state.days) p.set('days', state.days)
  if (!state.showWatched) p.set('unwatched', '1')
  if (state.savedOnly) p.set('saved', '1')
  if (!state.shorts) p.set('shorts', '0')
  if (state.q) p.set('q', state.q)
  for (const [k, v] of Object.entries(extra)) p.set(k, v)
  return p.toString()
}

let loadSeq = 0
async function loadVideos() {
  const seq = ++loadSeq
  const r = await api(`/api/videos?${query()}`)
  if (seq !== loadSeq) return
  state.videos = r.videos
  state.hasMore = r.hasMore
  $('#newBanner').hidden = true
  renderList()
}

async function loadMore() {
  const last = state.videos.at(-1)
  if (!last) return
  const r = await api(`/api/videos?${query({ before: last.published_ms })}`)
  state.videos.push(...r.videos)
  state.hasMore = r.hasMore
  $('#list').append(...r.videos.map((v) => renderCard(v)))
  $('#more').hidden = !state.hasMore
}

// Updates cards in place as summaries arrive, and offers newly found videos without moving the list
async function refreshVisible() {
  const seq = loadSeq
  const r = await api(`/api/videos?${query({ limit: Math.max(40, Math.min(state.videos.length, 100)) })}`)
  if (seq !== loadSeq) return
  const byId = new Map(state.videos.map((v, i) => [v.id, i]))
  let fresh = 0
  for (const v of r.videos) {
    if (!byId.has(v.id)) {
      if (!state.videos.length || v.published_ms > state.videos[0].published_ms) fresh++
      continue
    }
    state.videos[byId.get(v.id)] = v
    const el = $(`.card[data-id="${CSS.escape(v.id)}"]`)
    if (el && el._sig !== JSON.stringify(v)) {
      renderCard(v, el)
      if (playing?.id === v.id) ((playing = v), renderPlayerInfo())
    }
  }
  const banner = $('#newBanner')
  if (fresh) {
    banner.textContent = `${fresh} new video${fresh === 1 ? '' : 's'}. Show ${fresh === 1 ? 'it' : 'them'}`
    banner.hidden = false
  }
}

async function loadChannels() {
  const r = await api('/api/channels')
  state.channels = r.channels
  renderChannels()
}

function renderChannels() {
  const total = state.channels.reduce((n, c) => n + (c.unwatched || 0), 0)
  $('#channelCount').textContent = state.channels.length ? `(${state.channels.length})` : ''
  const row = (c) => `
    <li class="${state.channel === (c?.id ?? null) ? 'on' : ''}">
      <button class="pick" data-id="${esc(c?.id ?? '')}">
        <span class="name">${c ? esc(c.title) : 'All channels'}</span>
        ${c?.error ? '<span class="err" title="' + esc(c.error) + '">⚠</span>' : ''}
        <span class="n ${(c ? c.unwatched : total) ? 'has' : ''}" title="Unwatched videos">${c ? c.unwatched || 0 : total}</span>
      </button>
      ${c ? `<button class="rm" data-id="${esc(c.id)}" title="Remove ${esc(c.title)}" aria-label="Remove ${esc(c.title)}">✕</button>` : ''}
    </li>`
  $('#channels').innerHTML = row(null) + state.channels.map(row).join('')
  renderViewTitle()
}

function pickChannel(id) {
  state.channel = id || null
  renderChannels()
  loadVideos()
  if (matchMedia('(max-width: 820px)').matches) $('#sideBox').open = false
  window.scrollTo({ top: 0 })
}

// ---------- status ----------

function renderStatus() {
  const s = state.status
  if (!s) return
  const parts = []
  if (s.importing && s.importing.done < s.importing.total) parts.push(`Importing channels ${s.importing.done}/${s.importing.total}`)
  if (s.polling) parts.push('Checking channels…')
  else if (s.lastPollMs) parts.push(`Checked ${ago(s.lastPollMs)}`)
  const sum = s.summarizer
  const pauses = [sum.gemini?.paused && ['Gemini', sum.gemini.paused], sum.claude?.paused && ['Claude', sum.claude.paused]].filter(Boolean)
  if (!sum.enabled) parts.push('Summaries off')
  else if (sum.queued) parts.push(`Summarizing ${sum.queued}`)
  if (pauses.length) parts.push(`<span class="warn">${pauses.map(([w]) => w).join(' and ')} paused</span>`)
  $('#status').innerHTML = parts.join(' · ')
  const notice = $('#notice')
  notice.hidden = !pauses.length
  if (pauses.length) {
    notice.innerHTML = pauses.map(([w, p]) => `<div><b>${w} paused.</b> ${esc(p.reason)}</div>`).join('') + '<button class="link-btn" id="resume">Try now</button>'
    $('#resume').addEventListener('click', async () => {
      await api('/api/summarizer/resume', {})
      tick()
    })
  }
  $('#refreshBtn').classList.toggle('spin', !!s.polling)
  $('#signOut').hidden = !s.auth
  renderYouTube()
  renderBluesky()
  syncCardButtons()
  const imp = s.importing
  if (imp) {
    const msg = $('#importMsg')
    msg.hidden = false
    msg.classList.toggle('err', imp.failed.length > 0 && imp.done === imp.total)
    msg.textContent = imp.done < imp.total
      ? `Importing ${imp.done} of ${imp.total}…`
      : `Done: ${imp.added} channel${imp.added === 1 ? '' : 's'} added${imp.failed.length ? `, ${imp.failed.length} couldn’t be added` : ''}.`
  }
}

let lastSig = ''
async function tick() {
  try {
    state.status = await api('/api/status')
    renderStatus()
    // Refresh the list and counts when something changed on the server
    const s = state.status
    const sig = `${s.youtube.connected}|${s.youtube.playlist?.count}|${s.lastPollMs}|${s.summarizer.queued}|${s.summarizer.waiting}|${s.summarizer.current}|${s.importing?.done}`
    if (sig !== lastSig) {
      lastSig = sig
      await Promise.all([refreshVisible(), loadChannels()])
    }
  } catch {
    $('#status').innerHTML = '<span class="warn">Can’t reach Tubedash. Is it running?</span>'
  }
}

// ---------- YouTube playlist ----------

const canSave = () => !!(state.status?.youtube?.connected && state.status.youtube.playlist)
const onMac = /^(127\.0\.0\.1|localhost)$/.test(location.hostname)

let ytSig = ''
function renderYouTube() {
  const y = state.status?.youtube
  if (!y) return
  const sig = JSON.stringify(y)
  if (sig === ytSig) return
  ytSig = sig
  const box = $('#ytBox')
  box.hidden = false
  $('#savedWrap').hidden = !canSave()
  if (!canSave() && state.savedOnly) ($('#savedOnly').checked = false), (state.savedOnly = false)
  const connectUrl = `http://127.0.0.1:${y.signinPort || 4749}/oauth/start`
  const connect = (label) => onMac
    ? `<a class="primary" href="/oauth/start">${label}</a>`
    : `<span>${label} from your computer at <a href="${connectUrl}">127.0.0.1:${y.signinPort || 4749}</a>: Google only returns the sign-in there. If Tubedash runs on a server, run the reconnect command from the README first.</span>`
  let html = '<b>Save to YouTube</b>'
  if (!y.configured) {
    html += '<div class="row"><span>Save videos to your YouTube playlist: see “Save to YouTube” in the README to set it up.</span></div>'
  } else if (!y.connected) {
    html += `<div class="row">${connect(y.problem ? 'Reconnect YouTube' : 'Connect YouTube')}</div>`
  } else {
    html += y.playlist
      ? `<div class="row"><span>Saving to <b>${esc(y.playlist.title)}</b> (${y.playlist.count})${y.channel ? ` as ${esc(y.channel)}` : ''}</span></div>`
      : `<div class="row"><span>Connected${y.channel ? ` as ${esc(y.channel)}` : ''}</span></div>`
    html += `<div class="row"><button class="link-btn" id="ytRefresh" title="Find the playlist again and refresh what's saved">↻ Refresh</button><button class="link-btn" id="ytDisconnect">Disconnect</button></div>`
  }
  if (y.problem) html += `<div class="warn">${esc(y.problem)}</div>`
  box.innerHTML = html
  $('#ytRefresh')?.addEventListener('click', async () => {
    try {
      state.status.youtube = (await api('/api/youtube/refresh', {})).youtube
      renderYouTube()
      loadVideos()
    } catch (err) {
      toast(esc(err.message))
      tick()
    }
  })
  $('#ytDisconnect')?.addEventListener('click', async () => {
    if (!confirm('Disconnect YouTube? Tubedash will stop saving to your playlist. The playlist itself stays as it is.')) return
    await api('/api/youtube/disconnect', {})
    tick()
  })
}

// Redraws the cards when the Save or Share buttons should appear or go
let buttonsSig = ''
function syncCardButtons() {
  const sig = `${canSave()}|${canShare()}`
  if (sig === buttonsSig) return
  const first = !buttonsSig
  buttonsSig = sig
  if (first && sig === 'false|false') return
  for (const v of state.videos) {
    const el = $(`.card[data-id="${CSS.escape(v.id)}"]`)
    if (el) renderCard(v, el)
  }
}

// ---------- Bluesky ----------

const canShare = () => !!state.status?.bluesky?.configured
const bskyAccounts = () => state.status?.bluesky?.accounts ?? []
const postedTo = (v) => new Set((v.bsky_posts ?? []).map((p) => p.account))

// Each post with its own Delete; Share while some account hasn't posted the video yet
function bskyActions(v) {
  const many = bskyAccounts().length > 1
  const posts = (v.bsky_posts ?? []).map((p) => `<a class="link-btn posted" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer" title="Open the post on Bluesky">✓ ${many ? '@' + esc(p.account) : 'On Bluesky'}</a><button class="link-btn" data-act="bsky-delete" data-account="${esc(p.account)}" title="Delete the post from Bluesky">Delete post</button>`).join('')
  const left = bskyAccounts().some((a) => !postedTo(v).has(a.handle))
  return posts + (left ? '<button class="link-btn" data-act="share" title="Write a post about this video on Bluesky">Share on Bluesky</button>' : '')
}

let bskySig = ''
function renderBluesky() {
  const b = state.status?.bluesky
  if (!b) return
  const sig = JSON.stringify(b)
  if (sig === bskySig) return
  bskySig = sig
  const box = $('#bskyBox')
  box.hidden = false
  box.innerHTML = '<b>Share on Bluesky</b>' + (b.configured
    ? `<div class="row"><span>Posts only when you press Post, as:</span></div>`
      + b.accounts.map((a) => `<div class="acct"><b>@${esc(a.handle)}</b>${a.problem ? `<div class="warn">${esc(a.problem)}</div>` : ''}</div>`).join('')
    : '<div class="row"><span>Share videos to Bluesky: see “Share on Bluesky” in the README to set it up.</span></div>')
}

const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null
const charCount = (s) => (graphemes ? [...graphemes.segment(s)].length : [...s].length)

let composing = null
function openCompose(v) {
  composing = v
  // Accounts that haven't posted this video yet; the last one used comes first
  const done = postedTo(v)
  const open = bskyAccounts().filter((a) => !done.has(a.handle))
  const last = safeGet('bskyAccount')
  const pick = open.find((a) => a.handle === last) ?? open[0]
  $('#composeAccount').innerHTML = open.map((a) => `<option value="${esc(a.handle)}"${a === pick ? ' selected' : ''}>@${esc(a.handle)}</option>`).join('')
  $('#composePick').hidden = open.length < 2
  $('#composeAs').hidden = open.length >= 2
  $('#composeAs').textContent = pick ? `as @${pick.handle}` : ''
  // Suggested text: the gist, to trim to Bluesky's limit
  $('#composeText').value = v.summary ?? ''
  $('#composeThumb').src = `https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/mqdefault.jpg`
  $('#composeVideoTitle').textContent = v.title
  // The card carries the summary, never the creator's description
  $('#composeVideoDesc').textContent = (v.summary ?? '').split('\n').map((l) => l.trim()).filter(Boolean).join(' ') || `${v.channel} on YouTube`
  $('#composeErr').hidden = true
  updateCount()
  $('#compose').showModal()
  $('#composeText').focus()
}

function updateCount() {
  const max = state.status?.bluesky?.maxGraphemes ?? 300
  const n = charCount($('#composeText').value.trim())
  const el = $('#composeCount')
  el.textContent = n > max ? `${n} / ${max}: ${n - max} too many` : `${n} / ${max}`
  el.classList.toggle('over', n > max)
  $('#composePost').disabled = n > max
}

$('#composeText').addEventListener('input', updateCount)
$('#composeCancel').addEventListener('click', () => $('#compose').close())
$('#compose').addEventListener('close', () => (composing = null))
$('#composeForm').addEventListener('submit', async (e) => {
  e.preventDefault()
  const v = composing
  if (!v) return
  const btn = $('#composePost')
  btn.disabled = true
  btn.textContent = 'Posting…'
  try {
    const account = $('#composeAccount').value
    const r = await api('/api/bluesky/post', { id: v.id, text: $('#composeText').value, account })
    safeSet('bskyAccount', r.account)
    v.bsky_posts = [...(v.bsky_posts ?? []), { account: r.account, url: r.url }]
    $('#compose').close()
    redraw(v)
    toast(`Posted to Bluesky${bskyAccounts().length > 1 ? ` as @${esc(r.account)}` : ''} <a class="link-btn" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">Open</a>`, 6000)
  } catch (err) {
    $('#composeErr').textContent = err.message
    $('#composeErr').hidden = false
    tick()
  } finally {
    btn.textContent = 'Post'
    updateCount()
  }
})

// ---------- events ----------

let toastTimer
function toast(html, ms = 5000) {
  const t = $('#toast')
  t.innerHTML = html
  t.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (t.hidden = true), ms)
  return t
}

async function setWatched(v, watched) {
  v.watched = watched ? 1 : 0
  const el = $(`.card[data-id="${CSS.escape(v.id)}"]`)
  if (el) renderCard(v, el)
  await api('/api/videos/watched', { ids: [v.id], watched })
  loadChannels()
}

// ---------- watched videos leave the list ----------

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')

// Folds a card away; the cards below move up into its place, so the next video is where this one was
function removeCard(v) {
  const i = state.videos.indexOf(v)
  if (i < 0) return null
  const el = $(`.card[data-id="${CSS.escape(v.id)}"]`)
  const next = el?.nextElementSibling
  const hadFocus = el?.contains(document.activeElement)
  state.videos.splice(i, 1)
  const done = () => {
    el?.remove()
    renderEmpty()
    // If the card started above the top of the screen, bring the next one to where it was
    const header = $('.top').offsetHeight
    if (next?.isConnected && next.getBoundingClientRect().top < header) window.scrollBy({ top: next.getBoundingClientRect().top - header - 8 })
    if (hadFocus) (next?.querySelector('.title') ?? $('#more'))?.focus({ preventScroll: true })
  }
  if (!el || reducedMotion.matches) done()
  else {
    el.style.height = `${el.offsetHeight}px`
    el.classList.add('leaving')
    el.offsetHeight // start the fold from the card's current height
    el.classList.add('gone')
    let finished = false
    const finish = () => !finished && ((finished = true), done())
    el.addEventListener('transitionend', (e) => e.propertyName === 'height' && finish())
    setTimeout(finish, 400)
  }
  return { v, i }
}

// Puts a card back where it was (Undo)
function restoreCard({ v, i }) {
  if (state.videos.includes(v)) return
  const at = Math.min(i, state.videos.length)
  const before = state.videos[at]
  state.videos.splice(at, 0, v)
  const el = renderCard(v)
  const ref = before && $(`.card[data-id="${CSS.escape(before.id)}"]`)
  if (ref) $('#list').insertBefore(el, ref)
  else $('#list').append(el)
  renderEmpty()
}

// Marks watched and, unless watched videos are shown, takes the card out with an Undo
async function markWatched(v) {
  if (state.showWatched) return setWatched(v, true)
  v.watched = 1
  const removed = removeCard(v)
  try {
    await api('/api/videos/watched', { ids: [v.id], watched: true })
  } catch (err) {
    v.watched = 0
    if (removed) restoreCard(removed)
    throw err
  }
  loadChannels()
  offerUndo([removed].filter(Boolean))
}

function offerUndo(removed) {
  if (!removed.length) return
  const t = toast(`Marked watched <button class="link-btn" id="undoWatched">Undo</button>`, 6000)
  t.querySelector('#undoWatched').addEventListener('click', async () => {
    t.hidden = true
    for (const r of removed) {
      r.v.watched = 0
      restoreCard(r)
    }
    await api('/api/videos/watched', { ids: removed.map((r) => r.v.id), watched: false }).catch((err) => toast(esc(err.message)))
    loadChannels()
  })
}

// Videos opened from here: marked watched straight away, but their cards stay until you come back to this tab,
// so the list doesn't move while you're watching
const openedAway = new Set()
function cameBack() {
  if (document.visibilityState !== 'visible' || !openedAway.size) return
  const removed = [...openedAway].map((v) => removeCard(v)).filter(Boolean)
  openedAway.clear()
  offerUndo(removed)
}
document.addEventListener('visibilitychange', cameBack)
window.addEventListener('focus', cameBack)

// Redraws a video's card, and the player if it's showing that video
function redraw(v) {
  const el = $(`.card[data-id="${CSS.escape(v.id)}"]`)
  if (el) renderCard(v, el)
  if (playing?.id === v.id) ((playing = v), renderPlayerInfo())
}

// Going to YouTube itself (a modified click, or Open on YouTube) marks the video watched, as before
function openedOnYouTube(v) {
  if (v.watched) return
  if (!state.showWatched) openedAway.add(v)
  setTimeout(() => setWatched(v, true).then(() => playing?.id === v.id && renderPlayerInfo()).catch(() => openedAway.delete(v)), 300)
}

$('#list').addEventListener('click', (e) => {
  const card = e.target.closest('.card')
  const v = state.videos.find((x) => x.id === card?.dataset.id)
  if (v) handleAct(e, v)
})
$('#playerInfo').addEventListener('click', (e) => {
  if (!playing) return
  // Chapter times in the description jump the player there
  const at = e.target.closest('a[data-t]')
  if (at && ytPlayer?.seekTo) {
    e.preventDefault()
    ytPlayer.seekTo(Number(at.dataset.t), true)
    ytPlayer.playVideo?.()
    $('#player').scrollTo({ top: 0, behavior: 'smooth' })
    return
  }
  handleAct(e, playing)
})

async function handleAct(e, v) {
  const btn = e.target.closest('[data-act]')
  if (!btn) return
  const act = btn.dataset.act
  const inPlayer = !!btn.closest('#player')
  try {
    if (act === 'open') {
      // A plain click plays it here; Cmd/Ctrl/Shift-click or the middle button opens YouTube as a normal link
      if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        e.preventDefault()
        openPlayer(v)
      } else openedOnYouTube(v)
    } else if (act === 'youtube') {
      openedOnYouTube(v)
      closePlayer()
    } else if (act === 'watched') {
      if (v.watched) {
        await setWatched(v, false)
        redraw(v)
      } else {
        // Marking watched in the player closes it, and the card then leaves the list
        if (inPlayer) closePlayer()
        await markWatched(v)
      }
    } else if (act === 'channel') {
      if (inPlayer) closePlayer()
      pickChannel(v.channel_id)
    } else if (act === 'save') {
      btn.disabled = true
      const r = await api('/api/videos/save', { id: v.id, saved: !v.saved }).finally(() => (btn.disabled = false))
      v.saved = v.saved ? 0 : 1
      state.status.youtube = r.youtube
      redraw(v)
      renderYouTube()
      toast(v.saved ? `Saved to ${esc(r.youtube.playlist?.title ?? 'your playlist')}` : 'Removed from the playlist', 2500)
    } else if (act === 'share') {
      openCompose(v)
    } else if (act === 'bsky-delete') {
      const account = btn.dataset.account
      if (!confirm(`Delete this post from Bluesky${bskyAccounts().length > 1 ? ` (@${account})` : ''}? Replies and reposts of it will lose it too.`)) return
      btn.disabled = true
      await api('/api/bluesky/delete', { id: v.id, account }).finally(() => (btn.disabled = false))
      v.bsky_posts = (v.bsky_posts ?? []).filter((p) => p.account !== account)
      redraw(v)
      toast('Post deleted from Bluesky', 2500)
    } else if (act === 'summarize') {
      await api('/api/videos/summarize', { id: v.id })
      v.summary = null
      v.summary_status = 'queued'
      redraw(v)
      tick()
    }
  } catch (err) {
    toast(esc(err.message))
  }
}

// ---------- the player ----------

// YouTube's official IFrame Player API, loaded the first time a video is played
let ytApi = null
function loadYouTubeApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  return (ytApi ??= new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => (prev?.(), resolve(window.YT))
    const s = document.createElement('script')
    s.src = 'https://www.youtube.com/iframe_api'
    s.onerror = () => ((ytApi = null), s.remove(), reject(new Error('YouTube’s player didn’t load')))
    document.head.append(s)
  }))
}

let playing = null // the video in the player
let ytPlayer = null

function renderPlayerInfo() {
  const v = playing
  if (!v) return
  const open = $('#playerInfo details.desc')?.open
  $('#playerInfo').innerHTML = `
    <div class="title" id="playerTitle">${esc(v.title)}</div>
    <div class="meta">
      <button class="ch" data-act="channel" title="Show only this channel">${esc(v.channel)}</button>
      <span title="${esc(new Date(v.published_ms).toLocaleString())}">${ago(v.published_ms)}</span>
    </div>
    ${actionsHtml(v, true)}
    ${summaryHtml(v)}
    ${v.description.trim() ? `<details class="desc"${open ? ' open' : ''}><summary>Creator’s description</summary><div class="text">${richDescription(v)}</div></details>` : ''}`
}

// A fresh, empty place for YouTube's player (its API swaps the placeholder for its own frame)
function resetPlayerSlot() {
  for (const el of $('#playerFrame').querySelectorAll('#playerSlot, iframe')) el.remove()
  $('#playerFrame').prepend(Object.assign(document.createElement('div'), { id: 'playerSlot' }))
}

function playerMessage(html) {
  const msg = $('#playerMsg')
  msg.innerHTML = html
  msg.hidden = false
}

async function openPlayer(v) {
  playing = v
  const dlg = $('#player')
  dlg.classList.toggle('short', !!v.is_short)
  $('#playerMsg').hidden = true
  ytPlayer?.destroy?.()
  ytPlayer = null
  resetPlayerSlot()
  renderPlayerInfo()
  if (!dlg.open) dlg.showModal()
  dlg.scrollTo({ top: 0 })
  $('#playerClose').focus()
  const youtubeLink = `<a class="primary" href="${videoUrl(v)}" target="_blank" rel="noopener noreferrer" data-act="youtube">Open on YouTube ↗</a>`
  try {
    const YT = await loadYouTubeApi()
    if (playing !== v) return
    ytPlayer = new YT.Player('playerSlot', {
      videoId: v.id,
      // youtube.com rather than youtube-nocookie.com, so a browser signed in to YouTube can use Premium
      host: 'https://www.youtube.com',
      playerVars: { autoplay: 1, playsinline: 1, rel: 0, origin: location.origin },
      events: {
        onError: (e) => {
          if (playing !== v) return
          // 101 and 150 usually mean the creator doesn't allow embedding, but YouTube also uses them for its own refusals
          const why = e.data === 101 || e.data === 150 ? 'YouTube won’t play this video here. The creator may only allow it on YouTube.'
            : e.data === 100 ? 'YouTube says this video is private or has been removed.'
            : 'YouTube’s player couldn’t play this video.'
          playerMessage(`<div>${why}</div>${youtubeLink}`)
        },
      },
    })
  } catch (err) {
    if (playing === v) playerMessage(`<div>${esc(err.message)}.</div>${youtubeLink}`)
  }
}

function closePlayer() {
  const dlg = $('#player')
  if (dlg.open) dlg.close()
}

$('#playerClose').addEventListener('click', closePlayer)
$('#playerMsg').addEventListener('click', (e) => {
  if (e.target.closest('[data-act="youtube"]') && playing) {
    openedOnYouTube(playing)
    closePlayer()
  }
})
// Clicking the dark backdrop closes it too
$('#player').addEventListener('click', (e) => e.target === $('#player') && closePlayer())
// Closing stops the video and frees the player; focus goes back to the card
$('#player').addEventListener('close', () => {
  ytPlayer?.destroy?.()
  ytPlayer = null
  const v = playing
  playing = null
  resetPlayerSlot()
  if (v) $(`.card[data-id="${CSS.escape(v.id)}"] .title`)?.focus({ preventScroll: true })
})

$('#newBanner').addEventListener('click', () => {
  loadVideos()
  window.scrollTo({ top: 0 })
})
$('#more').addEventListener('click', () => loadMore().catch((err) => toast(esc(err.message))))

$('#channels').addEventListener('click', async (e) => {
  const rm = e.target.closest('.rm')
  if (rm) {
    const c = state.channels.find((x) => x.id === rm.dataset.id)
    if (!c || !confirm(`Remove ${c.title} and its videos and summaries from Tubedash?`)) return
    await api('/api/channels/remove', { id: c.id })
    if (state.channel === c.id) state.channel = null
    await loadChannels()
    return loadVideos()
  }
  const pick = e.target.closest('.pick')
  if (pick) pickChannel(pick.dataset.id)
})

$('#addForm').addEventListener('submit', async (e) => {
  e.preventDefault()
  const input = $('#addInput')
  const msg = $('#addMsg')
  const value = input.value.trim()
  if (!value) return
  const btn = e.submitter ?? $('#addForm button')
  btn.disabled = true
  msg.hidden = false
  msg.classList.remove('err')
  msg.textContent = 'Looking it up…'
  try {
    const r = await api('/api/channels', { input: value })
    const days = state.status?.backfillDays ?? 7
    msg.textContent = !r.added ? `${r.title} is already here.`
      : state.status?.autoSummarize ? `Added ${r.title}. Its videos from the last ${days} day${days === 1 ? '' : 's'} are being summarized.`
      : `Added ${r.title}. Click Summarize on any video for a summary.`
    input.value = ''
    await loadChannels()
    await loadVideos()
    tick()
  } catch (err) {
    msg.classList.add('err')
    msg.textContent = err.message
  } finally {
    btn.disabled = false
  }
})

$('#importFile').addEventListener('change', async (e) => {
  const file = e.target.files?.[0]
  if (!file) return
  const msg = $('#importMsg')
  msg.hidden = false
  msg.classList.remove('err')
  try {
    const r = await api('/api/channels/import', { csv: await file.text() })
    msg.textContent = `Importing ${r.total} channels…`
    tick()
  } catch (err) {
    msg.classList.add('err')
    msg.textContent = err.message
  }
  e.target.value = ''
})

function syncDays() {
  for (const b of $('#days').children) {
    const on = Number(b.dataset.value) === state.days
    b.classList.toggle('on', on)
    b.setAttribute('aria-checked', on)
    b.setAttribute('role', 'radio')
  }
}
$('#days').addEventListener('click', (e) => {
  const b = e.target.closest('button')
  if (!b) return
  state.days = Number(b.dataset.value)
  safeSet('days', String(state.days))
  syncDays()
  loadVideos()
})

$('#showWatched').checked = state.showWatched
$('#showWatched').addEventListener('change', (e) => {
  state.showWatched = e.target.checked
  safeSet('showWatched', state.showWatched ? '1' : '0')
  loadVideos()
})
$('#savedOnly').addEventListener('change', (e) => {
  state.savedOnly = e.target.checked
  loadVideos()
})
$('#shorts').checked = state.shorts
$('#shorts').addEventListener('change', (e) => {
  state.shorts = e.target.checked
  safeSet('shorts', state.shorts ? '1' : '0')
  loadVideos()
})

let searchTimer
$('#search').addEventListener('input', (e) => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    state.q = e.target.value.trim()
    loadVideos()
  }, 250)
})

$('#markAll').addEventListener('click', async () => {
  const ch = state.channels.find((c) => c.id === state.channel)
  if (!confirm(ch ? `Mark every ${ch.title} video as watched?` : 'Mark every video from every channel as watched?')) return
  await api('/api/videos/watched-all', { channel: state.channel })
  await Promise.all([loadVideos(), loadChannels()])
})

$('#refreshBtn').addEventListener('click', async () => {
  await api('/api/refresh', {})
  $('#refreshBtn').classList.add('spin')
  setTimeout(tick, 1000)
})

$('#signOut').addEventListener('click', async () => {
  await api('/api/logout', {}).catch(() => {})
  location.href = '/login'
})

// ---------- theme ----------

// Cycles Auto (follow the system) → Light → Dark
const THEMES = { auto: ['◐', 'Theme: automatic (follows your system). Click for light'], light: ['☀', 'Theme: light. Click for dark'], dark: ['☾', 'Theme: dark. Click for automatic'] }
function applyTheme(t) {
  if (t === 'auto') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = t
  const [icon, label] = THEMES[t]
  $('#themeBtn').textContent = icon
  $('#themeBtn').title = label
  $('#themeBtn').setAttribute('aria-label', label)
}
let theme = ['light', 'dark'].includes(safeGet('theme')) ? safeGet('theme') : 'auto'
applyTheme(theme)
$('#themeBtn').addEventListener('click', () => {
  theme = { auto: 'light', light: 'dark', dark: 'auto' }[theme]
  safeSet('theme', theme)
  applyTheme(theme)
})

// ---------- start ----------

// Coming back from Google's sign-in page
const ytParam = new URLSearchParams(location.search).get('youtube')
if (ytParam) {
  history.replaceState(null, '', '/')
  if (ytParam === 'connected') toast('YouTube connected', 3000)
}

if (matchMedia('(max-width: 820px)').matches) $('#sideBox').open = false
syncDays()
loadChannels().then(loadVideos).then(tick)
setInterval(tick, 15_000)
