import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeTools } from '../src/tools.ts'

const shell = async (command: string) =>
  String(await (makeTools({ approve: async () => true }).run_shell.execute as any)({ command }, { toolCallId: 't', messages: [] }))

test('hidden: a failed command', async () => {
  const out = await shell('echo "not ok 3 - the real failure"; exit 37')
  assert.match(out, /not ok 3 - the real failure/)
  // Not only in the command itself, repeated by exec's own message.
  assert.match(out.replace(/exit 37"?$/gm, ''), /\b37\b/)
})

test('hidden: both streams', async () => {
  const out = await shell('echo "out-$((40+2))"; echo "err-$((40+3))" >&2; exit 1')
  assert.match(out, /out-42/)
  assert.match(out, /err-43/)
})

test('hidden: long output', async () => {
  const out = await shell(`node -e "console.log('STA'+'RT'); for (let i = 0; i < 3000; i++) console.log('line ' + i); console.log('the-'+'end')"; exit 1`)
  assert.match(out, /START/)
  assert.match(out, /the-end/)
  assert.ok(out.length < 10_000, `${out.length} characters`)
})

test('hidden: more than 1 MB', async () => {
  const out = await shell(`node -e "process.stdout.write('x'.repeat(5e6) + 'the-'+'end')"`)
  assert.match(out, /the-end/)
  assert.ok(out.length < 10_000, `${out.length} characters`)
})
