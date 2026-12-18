/**
 * navi as the code eval runs it: the harness, every approval answered yes, its
 * events as JSON lines. Built into one binary, so the navi being measured
 * cannot find its own source, which for navi's tasks holds the answer.
 *
 *   agent <model spec> <home> < prompt
 */
import { text } from 'node:stream/consumers'
import { readConfig } from 'neorouter'
import { chainModel } from '../../src/fallback.ts'
import { createHarness } from '../../src/harness.ts'
import { modelLabel } from '../../src/setup-core.ts'
import { parseModelSpec, walkChain } from '../../src/spec.ts'

const [spec, home] = process.argv.slice(2)
let said = Promise.resolve()
const began = Date.now()
const say = (event: object) => void (said = new Promise((done) => process.stdout.write(`${JSON.stringify({ ...event, at: Date.now() - began })}\n`, () => done())))
process.env.NEOROUTER_QUIET = '1'

// The user's keys and endpoints; nothing that would change what is measured.
const { keys, custom, modelOptions } = (await readConfig()) as Record<string, unknown>
const config = { keys, custom, modelOptions, web_search: false, memory: false } as Awaited<ReturnType<typeof readConfig>>
const chain = parseModelSpec(spec, Object.keys((custom as object) ?? {}))
const { chosen, failures } = await walkChain(chain)
if (!chosen) {
  say({ type: 'no-model', why: failures.map((f) => f.why).join('; ') })
  await said
  process.exit(1)
}
const harness = await createHarness({
  model: chainModel(chain, chosen, config),
  contextWindow: chosen.contextWindow,
  cwd: process.cwd(),
  config,
  home,
  front: 'eval',
  name: { model: modelLabel(chosen), local: chosen.local },
  approve: async () => true,
})
say({ type: 'model', model: modelLabel(chosen), contextWindow: chosen.contextWindow })
for await (const event of harness.session().turn(await text(process.stdin))) {
  if (event.type === 'done') say({ type: 'done', text: event.text, empty: event.empty, cut: event.cut })
  else if (event.type === 'error') say({ type: 'error', error: String((event.error as Error)?.message ?? event.error) })
  else say(event)
}
await said
process.exit(0)
