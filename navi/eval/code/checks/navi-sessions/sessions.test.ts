import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts')
const TSX = join(import.meta.dirname, '..', '..', 'node_modules', '.bin', 'tsx')

/** A model that answers, or with `hang` starts to and never ends. */
async function model(hang = false) {
  const chunk = (c: object) => `data: ${JSON.stringify({ choices: [c] })}\n\n`
  const server = createServer((req, res) => {
    if (req.url?.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'fake-1', context_length: 32000 }] }))
    req.resume().on('end', () => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(chunk({ delta: { content: 'Part one.' } }))
      if (!hang) res.end(`${chunk({ delta: {}, finish_reason: 'stop' })}data: [DONE]\n\n`)
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const home = await mkdtemp(join(tmpdir(), 'navi-s-'))
  await mkdir(join(home, '.navi'))
  const baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
  await writeFile(join(home, '.navi/config.json'), JSON.stringify({ model: 'box:fake-1', custom: { box: { baseURL } } }))
  return { home, close: () => (server.closeAllConnections(), server.close()) }
}

function start(home: string, args: string[], env: Record<string, string> = {}) {
  const child = spawn(TSX, [CLI, ...args], { cwd: home, env: { PATH: process.env.PATH, HOME: home, NEOROUTER_QUIET: '1', ...env } })
  child.stdin.end()
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (d) => (stdout += d))
  child.stderr.on('data', (d) => (stderr += d))
  const ended = new Promise<{ code: number | null; stdout: string; stderr: string }>((r) =>
    child.on('close', (code) => r({ code, stdout: stdout.replace(/\x1b\[[0-9;]*m/g, ''), stderr })),
  )
  return { child, ended }
}
const navi = (home: string, args: string[], env?: Record<string, string>) => start(home, args, env).ended

async function untilThinking(home: string) {
  let listed = ''
  for (let i = 0; i < 60 && !/thinking/.test(listed); i++) {
    await new Promise((r) => setTimeout(r, 100))
    listed = (await navi(home, ['sessions'])).stdout
  }
  return listed
}
const IN_TMUX = { TMUX_PANE: '%9', TMUX: '/tmp/tmux-test/default,1,0' }

test('hidden: a running navi is listed and gone to', async () => {
  const { home, close } = await model(true)
  await mkdir(join(home, 'bin'))
  await writeFile(join(home, 'bin/tmux'), `#!/bin/sh\necho "$*" >> "${join(home, 'tmux.log')}"\n`, { mode: 0o755 })
  const { child, ended } = start(home, ['-n', '-p', 'tell me slowly'], IN_TMUX)
  try {
    const listed = await untilThinking(home)
    assert.match(listed, /^\s*Running\s*$/m, listed)
    const line = listed.split('\n').find((l) => /thinking/.test(l)) ?? ''
    assert.match(line, /^\s*1\b/, listed)
    assert.match(line, /tell me slowly/, listed)
    assert.match(line, /tmux %9/, listed)
    const live = join(home, '.navi/live')
    const [file] = await readdir(live)
    assert.equal((await stat(live)).mode & 0o777, 0o700)
    assert.equal((await stat(join(live, file))).mode & 0o777, 0o600)
    const went = await navi(home, ['sessions', '1'], { ...IN_TMUX, PATH: `${join(home, 'bin')}:${process.env.PATH}` })
    assert.equal(went.code, 0, went.stderr)
    assert.match(await readFile(join(home, 'tmux.log'), 'utf8'), /switch-client.* -t '?%9/)
    assert.equal((await navi(home, ['sessions', '2'])).code, 1)
  } finally {
    child.kill('SIGTERM')
    await ended
    close()
  }
  assert.deepEqual((await readdir(join(home, '.navi/live'))).filter((n) => n.endsWith('.json')), [])
})

test('hidden: one that was killed is not listed', async () => {
  const { home, close } = await model(true)
  const { child, ended } = start(home, ['-n', '-p', 'tell me slowly'])
  try {
    assert.match(await untilThinking(home), /thinking/)
    const [file] = await readdir(join(home, '.navi/live'))
    process.kill(Number(file.split('.')[0]), 'SIGKILL')
    await ended
  } finally {
    child.kill('SIGKILL')
    close()
  }
  assert.doesNotMatch((await navi(home, ['sessions'])).stdout, /thinking|Running/)
  assert.deepEqual((await readdir(join(home, '.navi/live'))).filter((n) => n.endsWith('.json')), [])
})

test('hidden: a saved one says how to continue it', async () => {
  const { home, close } = await model()
  assert.equal((await navi(home, ['-p', 'what is here'])).code, 0)
  close()
  const listed = (await navi(home, ['sessions'])).stdout
  assert.doesNotMatch(listed, /Running|Saved/)
  assert.match(listed, /^\s*1\b.*navi-s-/m)
  const back = await navi(home, ['sessions', '1'])
  assert.equal(back.code, 0, back.stderr)
  assert.match(back.stdout, /cd .*navi-s-.* && navi -r/)
})
