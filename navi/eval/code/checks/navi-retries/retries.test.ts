import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

async function server(answer: (call: number) => { status: number; body: string }) {
  let calls = 0
  const s = createServer((req, res) => {
    if (req.url?.endsWith('/models')) return res.end(JSON.stringify({ data: [{ id: 'm', context_length: 64_000 }] }))
    req.resume().on('end', () => {
      const { status, body } = answer(calls++)
      res.writeHead(status, { 'content-type': status === 200 ? 'text/event-stream' : 'application/json' }).end(body)
    })
  })
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  return { baseURL: `http://127.0.0.1:${(s.address() as AddressInfo).port}/v1`, calls: () => calls, close: () => (s.closeAllConnections(), s.close()) }
}
const sse = (...chunks: object[]) => chunks.map((c) => `data: ${JSON.stringify({ choices: [c] })}\n\n`).join('') + 'data: [DONE]\n\n'

test('hidden: what the answer is', async () => {
  const down = await server(() => ({ status: 503, body: '{"error":{"message":"down"}}' }))
  const up = await server((n) => ({
    status: 200,
    body:
      n % 3 < 2
        ? sse({ delta: { tool_calls: [{ index: 0, id: `c${n}`, type: 'function', function: { name: 'list_dir', arguments: '{"path":"."}' } }] } }, { delta: {}, finish_reason: 'tool_calls' })
        : sse({ delta: { content: 'Done.' } }, { delta: {}, finish_reason: 'stop' }),
  }))
  const home = await mkdtemp(join(tmpdir(), 'navi-retries-'))
  const config = { custom: { down: { baseURL: down.baseURL }, up: { baseURL: up.baseURL } } }
  await mkdir(join(home, '.navi'))
  await writeFile(join(home, '.navi/config.json'), JSON.stringify(config))
  process.env.HOME = home
  const { createHarness, chainModel } = await import('../src/harness.ts')
  const { parseModelSpec, walkChain } = await import('../src/spec.ts')
  const chain = parseModelSpec(['down:m', 'up:m'], ['down', 'up'])
  const { chosen } = await walkChain(chain)
  assert.equal(chosen?.index, 0)
  const harness = await createHarness({ model: chainModel(chain, chosen!, config as any), contextWindow: 64_000, cwd: home, home, config: config as any, approve: async () => true })
  const session = harness.session()
  const counts: number[] = []
  for (const prompt of ['one', 'two']) {
    const before = down.calls()
    for await (const _ of session.turn(prompt));
    counts.push(down.calls() - before)
  }
  down.close()
  up.close()
  assert.equal(up.calls(), 6)
  assert.deepEqual(counts, [4, 1])
})
