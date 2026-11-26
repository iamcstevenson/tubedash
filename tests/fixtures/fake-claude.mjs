#!/usr/bin/env node
// Stands in for the claude command in tests: reads the prompt, answers like `claude -p --output-format json`
let input = ''
process.stdin.on('data', (d) => (input += d)).on('end', () => {
  const title = input.match(/^Title: (.*)$/m)?.[1] ?? 'the video'
  console.log(JSON.stringify({ result: `This is about ${title}. It has a second point. It ends here.`, is_error: false, modelUsage: { 'claude-fake': {} } }))
})
