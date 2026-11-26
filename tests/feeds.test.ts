import { test } from 'node:test'
import assert from 'node:assert/strict'
import { useTestEnv } from './helpers.ts'

useTestEnv()
const { parseFeed, parseTakeoutCsv } = await import('../src/feeds.ts')
const { cleanSummary } = await import('../src/summarize.ts')

const FEED = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
 <yt:channelId>BJycsmduvYEL83R_U4JriQ</yt:channelId>
 <title>Marques Brownlee</title>
 <entry>
  <yt:videoId>vid1</yt:videoId>
  <title>Phones &amp; Tablets</title>
  <link rel="alternate" href="https://www.youtube.com/watch?v=vid1"/>
  <published>2026-10-30T12:00:00+00:00</published>
  <media:group><media:description>Line one &quot;quoted&quot;
Line two</media:description></media:group>
 </entry>
 <entry>
  <yt:videoId>vid2</yt:videoId>
  <title>A Short</title>
  <link rel="alternate" href="https://www.youtube.com/shorts/vid2"/>
  <published>2026-10-31T12:00:00+00:00</published>
  <media:group><media:description></media:description></media:group>
 </entry>
</feed>`

test('parseFeed reads the channel, videos, descriptions and Shorts', () => {
  const f = parseFeed(FEED)
  assert.equal(f.channelId, 'UCBJycsmduvYEL83R_U4JriQ')
  assert.equal(f.title, 'Marques Brownlee')
  assert.equal(f.entries.length, 2)
  assert.deepEqual(f.entries.map((e) => [e.id, e.title, e.isShort]), [['vid1', 'Phones & Tablets', false], ['vid2', 'A Short', true]])
  assert.equal(f.entries[0].description, 'Line one "quoted"\nLine two')
  assert.equal(f.entries[0].publishedMs, Date.parse('2026-10-30T12:00:00Z'))
})

test('parseTakeoutCsv finds each channel id once', () => {
  const csv = 'Channel Id,Channel Url,Channel Title\nUCBJycsmduvYEL83R_U4JriQ,http://www.youtube.com/channel/UCBJycsmduvYEL83R_U4JriQ,MKBHD\nUCHnyfMqiRRG1u-2MsSQLbXA,x,Veritasium\nUCBJycsmduvYEL83R_U4JriQ,y,dup\n'
  assert.deepEqual(parseTakeoutCsv(csv), ['UCBJycsmduvYEL83R_U4JriQ', 'UCHnyfMqiRRG1u-2MsSQLbXA'])
})

test('cleanSummary puts one sentence per line without breaking abbreviations', () => {
  assert.equal(
    cleanSummary('He reviews the Duo. It costs $2,000 and weighs 2.5 oz. He visited St. Louis and the U.S. Army base. Verdict: wait.'),
    'He reviews the Duo.\nIt costs $2,000 and weighs 2.5 oz.\nHe visited St. Louis and the U.S. Army base.\nVerdict: wait.',
  )
  assert.equal(cleanSummary('Here’s the gist:\n- **One** line.\n- Two line.\n- Three.'), 'One line.\nTwo line.\nThree.')
})
