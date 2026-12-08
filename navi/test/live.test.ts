import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lasted, listLive, liveDir, makeLive } from '../src/live.ts'

// SES-19
test('a running navi keeps a file saying what it does, private, and removes it when it ends', async () => {
  const home = await mkdtemp(join(tmpdir(), 'navi-live-'))
  const live = makeLive(home, { cwd: '/w', file: '/h/s.json', name: 'notes', model: 'fake-1' }, { TMUX_PANE: '%9', TMUX: '/tmp/tmux-1/default,123,0' }, 4242)
  const file = join(liveDir(home), '4242.json')
  const read = () => JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(statSync(liveDir(home)).mode & 0o777, 0o700)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.deepEqual({ ...read(), since: undefined }, { pid: 4242, cwd: '/w', file: '/h/s.json', name: 'notes', model: 'fake-1', state: 'idle', since: undefined, pane: '%9', socket: '/tmp/tmux-1/default' })
  live.set('thinking', `fix   the\nbuild ${'x'.repeat(100)}`)
  assert.equal(read().state, 'thinking')
  assert.equal(read().prompt, `fix the build ${'x'.repeat(66)}…`)
  live.set('waiting')
  assert.equal(read().state, 'waiting')
  assert.equal(read().prompt.startsWith('fix the build'), true, 'the prompt stays')
  live.close()
  assert.equal(existsSync(file), false)
  live.set('idle')
  assert.equal(existsSync(file), false, 'nothing written after it ends')
})

// SES-19: outside tmux, no pane.
test('outside tmux nothing names a pane', async () => {
  const home = await mkdtemp(join(tmpdir(), 'navi-live-'))
  const live = makeLive(home, { cwd: '/w' }, {}, 7)
  const got = JSON.parse(readFileSync(join(liveDir(home), '7.json'), 'utf8'))
  assert.equal(got.pane, undefined)
  assert.equal(got.socket, undefined)
  live.close()
})

// SES-20, SES-21
test('the running are listed waiting first, then thinking, then idle; the gone are deleted', async () => {
  const home = await mkdtemp(join(tmpdir(), 'navi-live-'))
  mkdirSync(liveDir(home), { recursive: true })
  const at = (pid: number, state: string, since: string) => writeFileSync(join(liveDir(home), `${pid}.json`), JSON.stringify({ pid, cwd: `/${pid}`, state, since }))
  at(1, 'idle', '2026-01-01T00:00:00Z')
  at(2, 'thinking', '2026-01-01T00:05:00Z')
  at(3, 'waiting', '2026-01-01T00:09:00Z')
  at(4, 'thinking', '2026-01-01T00:01:00Z')
  at(5, 'waiting', '2026-01-01T00:00:00Z')
  writeFileSync(join(liveDir(home), 'notes.txt'), 'not ours')
  const listed = listLive(home, (pid) => pid !== 5)
  assert.deepEqual(listed.map((l) => l.pid), [3, 4, 2, 1])
  assert.deepEqual(readdirSync(liveDir(home)).sort(), ['1.json', '2.json', '3.json', '4.json', 'notes.txt'])
  assert.deepEqual(listLive(join(home, 'nobody')), [])
})

test('how long, briefly', () => {
  const now = new Date('2026-01-03T00:00:00Z')
  assert.equal(lasted('2026-01-02T23:59:48Z', now), '12 s')
  assert.equal(lasted('2026-01-02T23:55:00Z', now), '5 min')
  assert.equal(lasted('2026-01-02T21:00:00Z', now), '3 h')
  assert.equal(lasted('2026-01-01T00:00:00Z', now), '2 days')
})
