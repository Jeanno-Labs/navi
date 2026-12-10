import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promptFrom, startsFresh } from '../src/args.ts'
import * as args from '../src/args.ts'
import { makeTools, printed } from '../src/tools.ts'

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'navi-'))
  await writeFile(join(dir, 'a.txt'), 'hello')
  await mkdir(join(dir, 'sub'))
  return dir
}

// CLI-1
test('-p is the prompt, and bare words are reported as stray', () => {
  assert.deepEqual(promptFrom(['-p', 'list the files']), { prompt: 'list the files', stray: [] })
  assert.deepEqual(promptFrom(['list', 'the', 'files']), { prompt: null, stray: ['list', 'the', 'files'] })
  assert.deepEqual(promptFrom(['-p', '']), { prompt: null, stray: [] })
})

test('reports no prompt when given nothing', () => {
  assert.deepEqual(promptFrom([]), { prompt: null, stray: [] })
})

// SES-3
test('bare navi starts fresh, a prompt continues, --resume continues', () => {
  assert.equal(startsFresh({ prompt: null, resume: false }), true)
  assert.equal(startsFresh({ prompt: 'hi', resume: false }), false)
  assert.equal(startsFresh({ prompt: null, resume: true }), false)
})

// TL-9
test('read_file returns the contents of a real file, numbered by line', async () => {
  const dir = await fixture()
  const tools = makeTools({ approve: async () => true })

  const out = await tools.read_file.execute!({ path: join(dir, 'a.txt') } as any, {} as any)

  assert.equal(out, '1→hello')
})

// TL-12
test('list_dir lists real entries', async () => {
  const dir = await fixture()
  const tools = makeTools({ approve: async () => true })

  const out = (await tools.list_dir.execute!({ path: dir } as any, {} as any)) as string

  assert.deepEqual(out.split('\n').sort(), ['a.txt', 'sub'])
})

// TL-50
test('run_shell runs the command once approved', async () => {
  const tools = makeTools({ approve: async () => true })

  const out = (await tools.run_shell.execute!({ command: 'echo hi' } as any, {} as any)) as string

  assert.equal(out.trim(), 'hi')
})

// TL-13
test('run_shell refuses and reports back when approval is declined', async () => {
  const asked: string[] = []
  const tools = makeTools({
    approve: async (cmd) => {
      asked.push(cmd)
      return false
    },
  })

  const out = (await tools.run_shell.execute!(
    { command: 'rm -rf /' } as any,
    {} as any,
  )) as string

  assert.deepEqual(asked, ['rm -rf /'])
  assert.match(out, /declined/i)
})

// TL-13
test('every shell command is asked about separately', async () => {
  const asked: string[] = []
  const tools = makeTools({
    approve: async (cmd) => {
      asked.push(cmd)
      return true
    },
  })

  await tools.run_shell.execute!({ command: 'echo one' } as any, {} as any)
  await tools.run_shell.execute!({ command: 'echo one' } as any, {} as any)

  assert.deepEqual(asked, ['echo one', 'echo one'])
})

// CLI-19, CLI-21
test('only /model and /help at the prompt are commands', () => {
  const { commandFrom } = args
  assert.deepEqual(commandFrom('/model'), { name: 'model', spec: '' })
  assert.deepEqual(commandFrom('/redo'), { name: 'redo' })
  assert.deepEqual(commandFrom('/model anthropic:claude-sonnet-5-5, local'), { name: 'model', spec: 'anthropic:claude-sonnet-5-5, local' })
  assert.deepEqual(commandFrom('/help'), { name: 'help' })
  // CLI-23: alone, /attach is still the command, never a prompt.
  assert.deepEqual(commandFrom('/attach'), { name: 'attach', path: '' })
  for (const line of ['/models', '/Users/me/file.txt what is this', 'model', 'what does /model do'])
    assert.equal(commandFrom(line), null, line)
})

const shell = (command: string, o: { signal?: AbortSignal; shellTimeout?: number } = {}) =>
  (makeTools({ approve: async () => true }, { shellTimeout: o.shellTimeout }).run_shell.execute as any)(
    { command },
    { toolCallId: 't', messages: [], abortSignal: o.signal },
  ) as Promise<string>

// TL-50
test('run_shell gives what a command printed, both streams told apart', async () => {
  assert.equal(await shell('echo hi'), 'hi\n')
  assert.equal(await shell('echo oops >&2'), 'oops\n')
  assert.equal(await shell('echo hi; echo oops >&2'), 'hi\n[stderr]\noops\n')
  assert.equal(await shell('true'), '(no output)')
  assert.equal(await shell("printf ' \\n' >&2"), '(no output)')
})

// TL-50: a test runner's report is on stdout, and used to be lost when it failed.
test('a failing command says its exit code and keeps stdout as well as stderr', async () => {
  assert.equal(await shell('echo "not ok 3 - the real failure"; exit 1'), 'command failed (exit 1):\nnot ok 3 - the real failure\n')
  assert.equal(await shell('echo "FAILED tests::foo"; echo "error: test failed" >&2; exit 101'), 'command failed (exit 101):\nFAILED tests::foo\n[stderr]\nerror: test failed\n')
  assert.equal(await shell('exit 3'), 'command failed (exit 3):\n(no output)')
  assert.equal(await shell('echo before; kill -9 $$'), 'command failed (SIGKILL):\nbefore\n')
})

// TL-50
test('a stopped command says so, with what it had printed', async () => {
  const stop = new AbortController()
  setTimeout(() => stop.abort(), 500)
  assert.equal(await shell('echo started; exec sleep 5', { signal: stop.signal }), 'command stopped:\nstarted\n')
})

// TL-50: a server that handles SIGTERM exits with a code of its own, 0 included.
test('a command that times out says so, however it takes being stopped', async () => {
  const server = (code: number) => `exec node -e "process.on('SIGTERM', () => process.exit(${code})); console.log('listening'); setTimeout(() => {}, 20000)"`
  for (const command of ['echo listening; exec sleep 20', server(143), server(0)])
    assert.equal(await shell(command, { shellTimeout: 1500 }), 'command stopped: still running after 1.5 s:\nlistening\n', command)
})

// TL-50
test('a command that prints without end is stopped and says so', async () => {
  assert.match(await shell('yes'), /^command stopped: it printed more than 50 MB:\ny\n/)
})

// TL-50: exec's own limit is 1 MB, which a verbose build passes.
test('a command may print more than 1 MB', async () => {
  const out = await shell(`node -e "process.stdout.write('x'.repeat(2_000_000) + 'END')"`)
  assert.match(out, /^x{2000}\n…\[1992003 characters left out\]…\nx+END$/)
})

// TL-51
test('long output loses its middle, never the end where the errors are', async () => {
  const out = await shell(`node -e "process.stdout.write('START' + 'x'.repeat(9000) + 'END')"; exit 1`)
  assert.match(out, /^command failed \(exit 1\):\nSTARTx+\n…\[1008 characters left out\]…\nx+END$/)
  assert.ok(out.length < 8100, `${out.length}`)
})

// TL-51
test('one long stream never crowds out the other', () => {
  const both = printed(`OUT${'o'.repeat(20_000)}FAILED`, `ERR${'e'.repeat(20_000)}LAST`)
  for (const kept of [/^OUT/, /FAILED\n\[stderr\]\nERR/, /LAST$/]) assert.match(both, kept)
  assert.ok(both.length < 8200, `${both.length}`)
  const short = printed(`${'o'.repeat(7000)}FAILED`, 'warning: unused\n')
  assert.doesNotMatch(short, /left out/)
})

// PRM-6, PRM-7
test('the prompt says run_shell asks every time, and asks for a plain answer', () => {
  const p = args.systemPrompt('/x')
  assert.match(p, /run_shell asks the user for approval every time; if they decline, do not retry it/)
  assert.match(p, /state it plainly\. Do not narrate your tool use/)
})
