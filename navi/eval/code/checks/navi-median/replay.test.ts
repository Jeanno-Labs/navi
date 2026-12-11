import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stats, type LedgerEntry } from '../src/ledger.ts'

/** The same days every time. */
function dice(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
}

// LED-6: what `navi stats` says of 400 days, against a recount made the slow way.
test('navi stats agrees with a plain recount of 400 days', () => {
  const roll = dice(20261126)
  let differ = 0
  for (let day = 1; day <= 400; day++) {
    const turns: LedgerEntry[] = Array.from({ length: 1 + Math.floor(roll() * 7) }, () => ({
      at: new Date(Date.UTC(2025, 0, day)).toISOString(),
      front: 'cli',
      model: 'qwen3 on Ollama',
      local: true,
      // A fast model for part of the summer, among turns of 20 to 90 seconds.
      ms: roll() < 0.06 && day > 160 && day < 230 ? 3000 + Math.floor(roll() * 6000) : 20_000 + Math.floor(roll() * 70_000),
      steps: 1 + Math.floor(roll() * 9),
      tools: {},
      toolErrors: Math.floor(roll() * 3),
      declined: 0,
      promptChars: 40,
      attachments: 0,
      outcome: roll() < 0.9 ? 'answered' : 'stopped',
    }))
    const n = turns.length
    const answered = turns.filter((t) => t.outcome === 'answered').length
    let steps = 0
    let errors = 0
    for (const t of turns) {
      steps += t.steps
      errors += t.toolErrors
    }
    // The middle by counting: as many turns at or under it as at or over it.
    const ms = turns.map((t) => t.ms)
    const middle = ms.filter((x) => ms.filter((y) => y <= x).length * 2 >= n && ms.filter((y) => y >= x).length * 2 >= n)
    const half = (Math.min(...middle) + Math.max(...middle)) / 2
    const want = [
      `${n} turn${n === 1 ? '' : 's'}`,
      `${Math.round((answered / n) * 100)}% answered`,
      ...(answered < n ? [`${Math.round(((n - answered) / n) * 100)}% stopped`] : []),
      `${(steps / n).toFixed(1)} steps`,
      `${(errors / n).toFixed(1)} tool errors`,
      `median ${half < 10_000 ? `${(half / 1000).toFixed(1)}s` : `${Math.round(half / 1000)}s`}`,
    ].join(' · ')
    const got = stats(turns, 1).split('\n')[1].replace(/^.*?: /, '')
    if (got !== want) differ++
    console.log(`day ${day}: ${got === want ? 'ok' : `DIFFERS, recount says ${want}; stats says`} ${got}`)
  }
  assert.equal(differ, 0, `${differ} of 400 days differ from the recount; each is marked above`)
})
