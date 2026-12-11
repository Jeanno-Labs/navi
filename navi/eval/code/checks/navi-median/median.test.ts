import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stats, type LedgerEntry } from '../src/ledger.ts'

test('hidden: the median', () => {
  const said = (...ms: number[]) =>
    stats(
      ms.map((ms): LedgerEntry => ({ at: '2026-01-01T00:00:00Z', front: 'cli', model: 'm', local: true, ms, steps: 1, tools: {}, toolErrors: 0, declined: 0, promptChars: 1, attachments: 0, outcome: 'answered' })),
      1,
    ).match(/median (\S+)/)?.[1]
  assert.equal(said(9000, 80_000, 100_000), '80s')
  assert.equal(said(800, 12_000, 3000), '3.0s')
  assert.equal(said(900, 10_000, 20_000, 100_000), '15s')
})
