import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promptFrom, startsFresh } from '../src/args.ts'
import * as args from '../src/args.ts'
import { makeShell, printed } from '../src/shell.ts'
import { makeTools } from '../src/tools.ts'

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

const shell = (command: string, o: { signal?: AbortSignal } = {}) =>
  (makeTools({ approve: async () => true }).run_shell.execute as any)(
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

// TL-52
test('a command still running at its time goes on, and can be waited for', async () => {
  const sh = makeShell(undefined, 0.3)
  assert.match(await sh.run('echo one; sleep 1; echo two; exit 3'), /^still running after 0\.\d s, so it goes on in the background as command 1; .*So far:\none\n$/)
  assert.match(await sh.output('1', { wait: 0 }), /^command 1 is still running after 0\.\d s\. New output:\n\(no output\)$/)
  assert.equal(await sh.output('1', { wait: 10 }), 'command 1 failed (exit 3). New output:\ntwo\n')
  assert.equal(await sh.output('1'), 'There is no command 1 running.')
  assert.equal(await sh.run('sleep 1; echo done', { seconds: 5 }), 'done\n')
})

// TL-53
test('a background command is given back at once, unless it fails at once', async () => {
  const sh = makeShell(undefined)
  const t = Date.now()
  assert.match(await sh.run('echo up; sleep 30', { background: true }), /^running in the background as command 1; .*So far:\nup\n$/)
  assert.ok(Date.now() - t < 5000)
  assert.equal(await sh.run('echo no such port >&2; exit 2', { background: true }), 'command failed (exit 2):\nno such port\n')
  assert.equal(await sh.output('7', { wait: 0 }), 'There is no command 7; running: 1.')
  assert.equal(await sh.stop('1'), 'command 1 stopped. New output:\n(no output)')
})

// TL-54: what the command started ends with it, and a server that takes SIGTERM its own way is still stopped.
test('stopping a command stops all it started', async () => {
  const sh = makeShell(undefined)
  const alive = (pid: number) => {
    try {
      return process.kill(pid, 0)
    } catch {
      return false
    }
  }
  const pidsOf = async (line: string) => (await sh.run(line, { background: true })).split('So far:\n')[1].trim().split('\n').map(Number)
  const child = await pidsOf('sh -c \'echo $$; sleep 60\' & sleep 60')
  const stubborn = await pidsOf(`node -e "process.on('SIGTERM', () => {}); console.log(process.pid); setTimeout(() => {}, 60000)" & wait`)
  assert.ok([...child, ...stubborn].every(alive))
  await sh.close()
  await new Promise((r) => setTimeout(r, 100))
  assert.deepEqual([...child, ...stubborn].filter(alive), [])
})

// TL-53
test('only commands still running count against how many may', async () => {
  const sh = makeShell(undefined)
  const begin = (line: string) => sh.run(line, { background: true })
  const said = await Promise.all(Array.from({ length: 10 }, () => begin('sleep 1.3')))
  assert.equal(said.filter((s) => s.startsWith('8 commands are running already')).length, 2)
  await new Promise((r) => setTimeout(r, 800))
  assert.match(await begin('sleep 5'), /^running in the background/)
  await sh.close()
})

// TL-55
test('a command in its first wait is stopped on closing, and what runs ends with navi', async () => {
  const sh = makeShell(undefined)
  const one = sh.run('sleep 20')
  await new Promise((r) => setTimeout(r, 100))
  await sh.close()
  assert.equal(await one, 'command stopped:\n(no output)')
  const script = `import { makeShell } from ${JSON.stringify(import.meta.resolve('../src/shell.ts'))}
process.once('SIGTERM', () => process.exit(143))
console.log((await makeShell(undefined).run('sh -c "echo \\$\\$; exec sleep 60" & wait', { background: true })).split('So far:\\n')[1].trim())
setInterval(() => {}, 1000)`
  const child = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), '--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'] })
  const pid = Number(await new Promise<string>((r) => child.stdout.once('data', (d) => r(String(d)))))
  assert.ok(process.kill(pid, 0))
  child.kill('SIGTERM')
  await new Promise((r) => child.once('exit', r))
  await new Promise((r) => setTimeout(r, 200))
  assert.throws(() => process.kill(pid, 0))
})

// TL-50: what a command leaves running keeps its output open, which used to hold the call until its time was up.
test('a command is over when its shell is, whatever it left behind; and nothing waits for typing', async () => {
  const t = Date.now()
  assert.equal(await shell('sleep 5 & echo started'), 'started\n')
  assert.equal(await shell('cat; echo done'), 'done\n')
  assert.ok(Date.now() - t < 4000)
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
