import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable, Writable } from 'node:stream'
import { CLI_NEXT_STEP, runSetup, type SetupDeps } from '../src/setup.ts'
import {
  describe,
  labelFor,
  links,
  loadConfig,
  modelLabel,
  NEXT_STEP,
  realDeps,
  saveConfig,
  setSlotIn,
  setupCore,
  type CoreDeps,
} from '../src/setup-core.ts'
import { makeLine } from '../src/approve.ts'
import { canPick, decodeKeys, pickList, type Key, type Keys } from '../src/picker.ts'
import { optionsFor, type Chosen, type Entry, type Failure } from '../src/spec.ts'
import { CallError, type Verdict } from 'neorouter'

/** A scripted answer: literal text, or computed from what has been printed so far. */
type Answer = string | null | ((out: string) => string)

/** The number of the most recently printed row with this label. */
const row = (label: string) => (out: string) => {
  const hits = [...out.matchAll(/^\s+(\d+)  (.*)$/gm)].filter((m) => m[2].startsWith(label))
  assert.ok(hits.length, `no row "${label}" in:\n${out}`)
  return hits.at(-1)![1]
}

/** What each provider lists. */
const MODELS: Record<string, string[]> = {
  anthropic: ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-old-1'],
  openrouter: ['deepseek/deepseek-v4.1-flash', 'some/free-model'],
  groq: ['openai/gpt-oss-120b'],
}

interface World {
  config?: Record<string, any>
  /** Models on the local servers; `localUp` replaces it on each local recheck. */
  local?: string[]
  localUp?: string[][]
  /** Models on an installed runtime that is not running: found only by a resolve that may launch. */
  idle?: string[]
  key?: Verdict
  env?: Record<string, string>
  /** Base URLs that answer a model list, with what they list. */
  endpoints?: Record<string, string[]>
  /** The test question fails with this. */
  askError?: string
  /** The test question to this provider (or `local`) fails with this error. */
  askFails?: Record<string, Error>
  /** `claude` and `codex`: on PATH, and logged in (SET-36). */
  clis?: Record<string, { installed: boolean; loggedIn: boolean }>
  /** Whether running a login logs it in (SET-38). */
  loginWorks?: boolean
}

/**
 * A terminal keeping what is on screen, with enough of VT100 for the picker's
 * redraws: text, newline, carriage return, cursor up, clear below.
 */
function terminal(rows = 24, columns = 80) {
  const lines = ['']
  let row = 0
  let raw = ''
  const write = (s: string) => {
    raw += s
    for (const m of s.matchAll(/\x1b\[\??([\d;]*)([A-Za-z])|([^\x1b])/g)) {
      if (m[3] === '\n') lines[++row] ??= ''
      else if (m[3] === '\r') continue
      else if (m[3] !== undefined) lines[row] += m[3]
      else if (m[2] === 'A') row -= Number(m[1] || 1)
      else if (m[2] === 'J') lines.splice(row, Infinity, '')
    }
  }
  return { write, screen: () => lines.join('\n'), raw: () => raw, size: () => ({ rows, columns }) }
}

/** Scripted keys on a fake terminal; counts opens and closes, which must pair. */
function keyboard(script: Key[], t = terminal()) {
  const state = { opened: 0, closed: 0, open: false }
  const keys: Keys = {
    open: () => {
      assert.ok(!state.open, 'opened twice')
      state.opened++
      state.open = true
    },
    close: () => {
      state.closed++
      state.open = false
    },
    next: async () => (script.length ? script.shift()! : null),
    write: t.write,
    size: t.size,
  }
  return { keys, state, ...t }
}

/** A fake world behind the real core, and a scripted user in front of the CLI. */
function fake(answers: Answer[], w: World = {}, kb?: ReturnType<typeof keyboard>) {
  const out: string[] = []
  const saved: Record<string, any>[] = []
  /** Each resolve, and whether it was allowed to launch. */
  const resolves: boolean[] = []
  let config = structuredClone(w.config ?? {})
  let local = w.local ?? []
  const localUp = [...(w.localUp ?? [])]
  const env = w.env ?? {}
  const next = async () => {
    const a = answers.length ? answers.shift()! : null
    return typeof a === 'function' ? a(out.join('\n')) : a
  }
  const hasKey = (p: string) => !!config.keys?.[p] || Object.keys(env).some((k) => k.startsWith(p.toUpperCase()))
  const listFor = (name: string): string[] | null => {
    const c = config.custom?.[name]
    if (c) return w.endpoints?.[c.baseURL] ?? null
    return hasKey(name) ? (MODELS[name] ?? []) : null
  }
  const clis = structuredClone(w.clis ?? {})
  const runs: string[][] = []
  const resolveLink = (e: Entry, launch: boolean): Omit<Chosen, 'index'> | null => {
    const base = { entry: e, options: optionsFor(e), contextWindow: 8192 }
    const cli = clis[e.provider ?? '']
    if (e.where === 'remote' && cli) return cli.loggedIn ? { ...base, backend: e.provider!, modelId: e.id ?? 'default', local: false } : null
    if (e.where === 'local') {
      if (launch && w.idle && !local.length) local = w.idle
      const id = e.id ?? local[0]
      return id && local.includes(id) ? { ...base, backend: 'lmstudio', modelId: id, local: true } : null
    }
    const list = listFor(e.provider!)
    const id = e.id ?? (e.provider === 'openrouter' ? 'some/free-model' : undefined)
    return list && id && list.includes(id) ? { ...base, backend: e.provider!, modelId: id, local: false } : null
  }
  const deps: CoreDeps = {
    load: async () => structuredClone(config),
    save: async (c) => {
      config = structuredClone(c)
      saved.push(structuredClone(c))
    },
    env,
    resolve: async (chain, { launch }) => {
      resolves.push(launch)
      const failures: Failure[] = []
      for (const [index, entry] of chain.entries()) {
        const got = resolveLink(entry, launch)
        if (got) return { chosen: { ...got, index }, failures }
        failures.push({ entry, index, why: 'it is not there' })
      }
      return { chosen: null, failures }
    },
    localModels: async () => local.map((id) => ({ backend: 'lmstudio', id })),
    checkKey: async () => w.key ?? 'ok',
    fetchModels: async (server) => {
      const known = MODELS[server.backend]
      const listed = known && !config.custom?.[server.backend] ? known : w.endpoints?.[server.baseURL]
      if (!listed) return { ok: false, why: 'unreachable', message: `could not reach ${server.baseURL}` }
      if (server.auth === 'wrong') return { ok: false, why: 'rejected', message: `${server.baseURL} answered 401` }
      return { ok: true, models: listed.map((id) => ({ id })) }
    },
    ask: async (options) => {
      if (w.askError) throw new Error(w.askError)
      const fails = w.askFails?.[options.provider ?? 'local']
      if (fails) throw fails
      return 'Hello there!'
    },
    cliStatus: async (id) => clis[id] ?? { installed: false, loggedIn: false },
  }
  const core = setupCore(deps)
  // Rechecking for a local model is when a server can appear.
  const recheck = core.recheckLocal
  core.recheckLocal = async () => {
    if (localUp.length) local = localUp.shift()!
    return recheck()
  }
  // A stub login: never a real one (SET-38).
  const run = async (argv: string[]) => {
    runs.push(argv)
    const cli = clis[argv[0]]
    if (cli && w.loginWorks) cli.loggedIn = true
    return w.loginWorks ? 0 : 1
  }
  const print = (s: string) => {
    out.push(s)
    kb?.write(`${s}\n`)
  }
  const d: SetupDeps = { ask: next, askSecret: next, print, core, run, keys: kb?.keys }
  return { d, core, out: () => out.join('\n'), saved, config: () => config, resolves, runs }
}

const KEYED = { keys: { anthropic: 'k' } }

// SET-1, SET-13, MOD-17
test('an empty config shows the local model as primary and no fallback', async () => {
  const f = fake([''], { local: ['qwen3-4b'] })
  assert.equal(await runSetup(f.d), 0)
  assert.match(f.out(), /Model\s+any local model \(fastest\)/)
  assert.match(f.out(), /Backup\s+none/)
  assert.match(f.out(), /navi answers with qwen3-4b \(on this computer\)/)
  assert.equal(f.saved.length, 0)
})

test('says when the answer is remote, and which slot answers', async () => {
  const f = fake([''], { config: { ...KEYED, model: ['local', 'anthropic:claude-sonnet-5-5'] } })
  await runSetup(f.d)
  assert.match(f.out(), /Backup\s+claude-sonnet-5-5 on Anthropic/)
  // SET-25: model first.
  assert.match(f.out(), /claude-sonnet-5-5 on Anthropic, the backup \(REMOTE/)
})

test('reports when nothing answers', async () => {
  const f = fake([''])
  assert.equal(await runSetup(f.d), 1)
  assert.match(f.out(), /can't find a running model/)
})

test('shows links after the fallback', async () => {
  const f = fake([''], { config: { model: ['local', 'best', 'x/y'] } })
  await runSetup(f.d)
  assert.match(f.out(), /Then\s+x\/y on OpenRouter/)
})

// SET-2
test('--check exits 0 when a model answers and asks nothing', async () => {
  const f = fake(['1'], { local: ['qwen3-4b'] })
  assert.equal(await runSetup(f.d, { check: true }), 0)
  assert.doesNotMatch(f.out(), /Primary/)
})

test('--check exits 1 with the next step when nothing answers', async () => {
  const f = fake(['1'])
  assert.equal(await runSetup(f.d, { check: true }), 1)
  assert.match(f.out(), /navi setup/)
  assert.ok(f.out().includes(CLI_NEXT_STEP))
  assert.equal(f.saved.length, 0)
})

// SET-1, MOD-21
test('--check says why each link failed', async () => {
  const f = fake(['1'], { config: { ...KEYED, model: ['local:qwen3-4b', 'anthropic:claude-sonnet-5-5'] } })
  assert.equal(await runSetup(f.d, { check: true }), 0)
  assert.match(f.out(), /the backup \(REMOTE[^\n]*\n- The model, qwen3-4b on this computer: it is not there\./)
})

test('--check lists every link when nothing answers', async () => {
  const f = fake(['1'], { config: { model: ['local:qwen3-4b', 'anthropic:claude-sonnet-5-5'] } })
  assert.equal(await runSetup(f.d, { check: true }), 1)
  assert.match(f.out(), /- The model, qwen3-4b on this computer: it is not there\.\n- The backup, claude-sonnet-5-5 on Anthropic: it is not there\./)
})

// SET-34, MOD-43: a model that resolves but does not answer is found out, and the backup asked
test('--check asks the model, and a busy one hands over to the backup', async () => {
  const f = fake(['1'], {
    local: ['qwen3-4b'],
    config: { ...KEYED, model: ['local:qwen3-4b', 'anthropic:claude-sonnet-5-5'] },
    askFails: { local: new CallError('neorouter: … responded 429', 'busy', '429 capacity (queueFull)', 429) },
  })
  assert.equal(await runSetup(f.d, { check: true }), 0)
  assert.match(f.out(), /navi answers with claude-sonnet-5-5 on Anthropic, the backup \(REMOTE[^\n]*\n- The model, qwen3-4b on this computer: it is busy or at capacity \(429 capacity \(queueFull\)\)\./)
})

test('--check exits 1 when no link answers the test question', async () => {
  const refused = new CallError('neorouter: … responded 401', 'key', '401 invalid x-api-key', 401)
  const f = fake(['1'], {
    local: ['qwen3-4b'],
    config: { ...KEYED, model: ['local:qwen3-4b', 'anthropic:claude-sonnet-5-5'] },
    askFails: { local: new CallError('neorouter: … did not respond', 'unreachable', 'connection refused'), anthropic: refused },
  })
  assert.equal(await runSetup(f.d, { check: true }), 1)
  assert.match(f.out(), /- The model, qwen3-4b on this computer: it could not be reached \(connection refused\)\.\n- The backup, claude-sonnet-5-5 on Anthropic: it had its key refused \(401 invalid x-api-key\)\./)
  assert.ok(f.out().includes(CLI_NEXT_STEP))
})

// SET-27: the core's own next step names no command.
test('the core words the next step without naming a command', () => {
  assert.doesNotMatch(NEXT_STEP, /navi setup|`/)
  assert.ok(CLI_NEXT_STEP.startsWith(NEXT_STEP))
  assert.match(CLI_NEXT_STEP, /run `navi setup`/)
})

// SET-24, MOD-18
test('opening setup starts no runtime; picking a model or --check may', async () => {
  const f = fake([''], { idle: ['qwen3-4b'] })
  assert.equal(await runSetup(f.d), 1)
  assert.deepEqual(f.resolves, [false])
  assert.match(f.out(), /can't find a running model/)

  const g = fake(['1'], { idle: ['qwen3-4b'] })
  assert.equal(await runSetup(g.d, { check: true }), 0)
  assert.deepEqual(g.resolves, [true])

  const h = fake([row('any local model'), ''], { idle: ['qwen3-4b'] })
  assert.equal(await runSetup(h.d), 0)
  assert.deepEqual(h.resolves, [false, true])
  assert.match(h.out(), /navi answers with qwen3-4b \(/)
})

// SET-18
test('one list offers this computer, providers and servers, for the model and the backup alike; the backup also none', async () => {
  const f = fake(['b', '', ''], { config: { custom: { homelab: { baseURL: 'http://lab:8000/v1' } } } })
  await runSetup(f.d)
  const [primary, fallback] = f.out().split('Choose a backup')
  for (const listing of [primary, fallback]) assert.match(listing, /On this computer[\s\S]*With your API key[\s\S]*Anthropic[\s\S]*Your own server[\s\S]*homelab[\s\S]*Add a server/)
  assert.match(primary, /b {2}a backup, for when the model does not answer \(now: none\)/)
  assert.doesNotMatch(primary, /\d+  none/)
  assert.match(fallback, /\d+  none/)
})

test('the fallback can be none, and never lists the primary', async () => {
  const f = fake(['b', ''], { config: { model: ['local:a', 'local'] }, local: ['a', 'b'] })
  await runSetup(f.d)
  const listing = f.out().split('Choose a backup')[1].split('Choose the model')[0]
  assert.doesNotMatch(listing, /\d+  a\b/)
  assert.match(listing, /\d+  b/)

  const g = fake(['b', row('none'), ''], { config: { model: ['local:a', 'local'] }, local: ['a'] })
  assert.equal(await runSetup(g.d), 0)
  assert.deepEqual(g.saved.at(-1)?.model, ['local:a'])
})

// SET-21, SET-17, SET-11
test('a local model becomes the primary, saved with local:, and is asked a question', async () => {
  const f = fake([row('qwen/qwen3-8b'), ''], { local: ['qwen3-4b', 'qwen/qwen3-8b'] })
  assert.equal(await runSetup(f.d), 0)
  assert.deepEqual(f.saved.at(-1)?.model, ['local:qwen/qwen3-8b'])
  // SET-25: listed and named by the model, never the server's app.
  assert.match(f.out(), /\d+  qwen\/qwen3-8b$/m)
  assert.match(f.out(), /navi answers with qwen\/qwen3-8b \(/)
  assert.doesNotMatch(f.out(), /lmstudio ·|  lmstudio/)
  assert.match(f.out(), /It answered the test question: Hello there!/)
})

test('the current pick is marked', async () => {
  const f = fake(['', '', ''], { config: { model: ['local:a'] }, local: ['a', 'b'] })
  await runSetup(f.d)
  assert.match(f.out(), /\d+  a.*\(current\)/)
})

// SET-11
test('a test question that fails shows the error', async () => {
  const f = fake([row('a'), ''], { local: ['a'], askError: 'it timed out' })
  await runSetup(f.d)
  assert.match(f.out(), /It didn't answer the test question: it timed out/)
})

// SET-5
test('local help checks again until a model is found, then lists it', async () => {
  const f = fake([row('Help getting a model'), '', '', row('qwen3-4b'), ''], {
    localUp: [[], ['qwen3-4b']],
  })
  assert.equal(await runSetup(f.d), 0)
  assert.match(f.out(), /lmstudio\.ai/)
  assert.match(f.out(), /ollama\.com/)
  assert.match(f.out(), /Nothing yet/)
  assert.match(f.out(), /Found qwen3-4b\./)
  assert.deepEqual(f.saved.at(-1)?.model, ['local:qwen3-4b'])
})

test('going back from local help saves nothing', async () => {
  const f = fake([row('Help getting a model'), 'b', '', '', ''])
  assert.equal(await runSetup(f.d), 1)
  assert.equal(f.saved.length, 0)
})

// SET-19
test('providers are listed by name, marking those with a key', async () => {
  const f = fake(['', '', ''], { config: KEYED, env: { GROQ_API_KEY: 'g' } })
  await runSetup(f.d)
  for (const name of ['OpenAI', 'Anthropic', 'Google Gemini', 'OpenRouter', 'Groq', 'DeepSeek', 'Mistral', 'xAI'])
    assert.match(f.out(), new RegExp(`\\d+  ${name}`))
  assert.match(f.out(), /Anthropic +key saved/)
  assert.match(f.out(), /Groq +key from GROQ_API_KEY/)
  assert.doesNotMatch(f.out(), /OpenAI +key/)
})

// SET-6, SET-20
test('a provider without a key asks for one, checks it, saves it, then lists models', async () => {
  const f = fake([row('Anthropic'), 'sk-ant-good', row('claude-haiku-5-5'), ''])
  assert.equal(await runSetup(f.d), 0)
  assert.match(f.out(), /platform\.claude\.com\/settings\/keys/)
  assert.equal(f.saved[0].keys.anthropic, 'sk-ant-good')
  assert.deepEqual(f.saved.at(-1)?.model, ['anthropic:claude-haiku-5-5'])
  assert.match(f.out(), /REMOTE/)
})

test('a rejected key is not saved', async () => {
  const f = fake([row('OpenRouter'), 'sk-or-bad', '', '', ''], { key: 'rejected' })
  assert.equal(await runSetup(f.d), 1)
  assert.equal(f.saved.length, 0)
  assert.match(f.out(), /OpenRouter didn't accept that key\. Nothing was saved/)
})

test('a key that cannot be checked is not saved, and setup says why', async () => {
  const f = fake([row('OpenRouter'), 'sk-or-maybe', '', '', ''], { key: 'unreachable' })
  assert.equal(await runSetup(f.d), 1)
  assert.equal(f.saved.length, 0)
  assert.match(f.out(), /Couldn't reach OpenRouter/)
})

test('a provider with a key can have it replaced', async () => {
  const f = fake([row('Anthropic'), row('Replace the key'), 'sk-ant-new', '', '', '', ''], {
    config: KEYED,
  })
  await runSetup(f.d)
  assert.equal(f.saved.at(-1)?.keys.anthropic, 'sk-ant-new')
})

// SET-20
test('hand-picked models the provider still offers come first, then all models', async () => {
  const f = fake([row('Anthropic'), row('All models…'), row('claude-old-1'), ''], { config: KEYED })
  assert.equal(await runSetup(f.d), 0)
  const picks = f.out().slice(f.out().indexOf('Models on Anthropic:'), f.out().indexOf('All models on Anthropic:'))
  assert.match(picks, /claude-sonnet-5-5/)
  // In the code's list but not the provider's: not shown.
  assert.doesNotMatch(picks, /claude-opus-5-5|claude-old-1/)
  assert.deepEqual(f.saved.at(-1)?.model, ['anthropic:claude-old-1'])
})

// SET-22, MOD-15
test('a custom endpoint is checked, saved under custom.<name>, and its models listed', async () => {
  const f = fake(
    ['b', row('Add a server'), 'homelab', 'http://box:8000/', '', row('qwen3-27b'), ''],
    { local: ['a'], endpoints: { 'http://box:8000/v1': ['qwen3-27b'] } },
  )
  assert.equal(await runSetup(f.d), 0)
  // Tried as typed, then with /v1.
  assert.deepEqual(f.config().custom, { homelab: { baseURL: 'http://box:8000/v1' } })
  assert.deepEqual(f.saved.at(-1)?.model, ['local', 'homelab:qwen3-27b'])
  // SET-33: the change is said right above the question that follows it.
  assert.match(f.out(), /The backup is now qwen3-27b on homelab \(was none\)\.\n.*navi answers with a .*\n.*It answered the test question: Hello there!/)
})

test('a saved endpoint lists its models', async () => {
  const f = fake([row('homelab'), row('m2'), ''], {
    config: { custom: { homelab: { baseURL: 'http://box/v1', key: 's' } } },
    endpoints: { 'http://box/v1': ['m1', 'm2'] },
  })
  assert.equal(await runSetup(f.d), 0)
  assert.match(f.out(), /homelab +http:\/\/box\/v1/)
  assert.deepEqual(f.saved.at(-1)?.model, ['homelab:m2'])
})

test('an endpoint that does not answer is not saved', async () => {
  const f = fake([row('Add a server'), 'homelab', 'http://nowhere/v1', '', '', '', ''])
  await runSetup(f.d)
  assert.equal(f.saved.length, 0)
  assert.match(f.out(), /Couldn't list models at http:\/\/nowhere\/v1\. Nothing was saved/)
})

test('a custom name may not be a provider id or local', async () => {
  const f = fake([row('Add a server'), 'openai', 'local', '', '', '', ''])
  await runSetup(f.d)
  assert.match(f.out(), /openai is taken by OpenAI/)
  assert.match(f.out(), /local is taken by local models/)
  assert.equal(f.saved.length, 0)
})

// SET-28
test('a saved key can be removed after confirming; other fields stay', async () => {
  const config = { keys: { anthropic: 'k', groq: 'g' }, approve: 'ask' }
  const no = fake([row('Anthropic'), row('Remove the saved key'), 'n', '', '', ''], { config })
  await runSetup(no.d)
  assert.equal(no.saved.length, 0)
  const f = fake([row('Anthropic'), row('Remove the saved key'), 'y', '', ''], { config })
  await runSetup(f.d)
  assert.match(f.out(), /Key removed\./)
  assert.deepEqual(f.config(), { keys: { groq: 'g' }, approve: 'ask' })
})

test('removing a saved key says when the environment still keys the provider', async () => {
  const f = fake([], { config: KEYED, env: { ANTHROPIC_API_KEY: 'e' } })
  assert.deepEqual(await f.core.removeKey('anthropic'), { ok: true, still: 'ANTHROPIC_API_KEY' })
  assert.deepEqual(f.config().keys, {})
  // Nothing saved is nothing to remove.
  assert.equal((await f.core.removeKey('anthropic')).ok, false)
  assert.equal((await f.core.removeKey('nope')).ok, false)
  assert.equal(f.saved.length, 1)
})

test('a key from the environment alone offers no removal', async () => {
  const f = fake([row('Groq'), '', '', '', ''], { env: { GROQ_API_KEY: 'g' } })
  await runSetup(f.d)
  assert.doesNotMatch(f.out(), /Remove the saved key/)
})

test('a custom endpoint can be removed, unless the chain uses it', async () => {
  const custom = { homelab: { baseURL: 'http://box/v1' }, spare: { baseURL: 'http://spare/v1' } }
  const f = fake([row('Remove a server'), row('spare'), 'y', '', '', ''], {
    config: { model: ['local', 'homelab:m1'], custom },
  })
  await runSetup(f.d)
  assert.match(f.out(), /Removed spare\./)
  assert.deepEqual(f.config().custom, { homelab: custom.homelab })
  assert.deepEqual(f.config().model, ['local', 'homelab:m1'])

  const used = await f.core.removeCustom('homelab')
  assert.equal(used.ok, false)
  assert.match(!used.ok ? used.message : '', /homelab answers as the fallback; change that first/)
  assert.deepEqual(f.config().custom, { homelab: custom.homelab })
  assert.equal((await f.core.removeCustom('gone')).ok, false)
})

// SET-23: the core alone, as a front end such as Raycast calls it.
test('the core answers with data and never prompts', async () => {
  const f = fake([], { config: KEYED, local: ['a'] })
  const status = await f.core.status()
  assert.equal(status.primary.label, 'any local model (fastest)')
  assert.equal(status.answering?.label, 'a')
  assert.equal(status.onlyRunning, false)
  assert.equal((await f.core.status({ launch: false })).onlyRunning, true)
  assert.deepEqual(
    (await f.core.slotMenu(1)).groups.map((g) => g.id),
    ['providers', 'local', 'custom'],
  )
  assert.equal((await f.core.slotMenu(0)).none, null)
  const models = await f.core.providerModels('anthropic', 0)
  assert.ok(models.ok)
  assert.deepEqual(
    models.recommended.map((c) => c.value),
    ['anthropic:claude-sonnet-5-5', 'anthropic:claude-haiku-5-5'],
  )
  assert.equal((await f.core.saveKey('anthropic', '  ')).ok, false)
  const set = await f.core.setSlot(1, 'anthropic:claude-sonnet-5-5')
  assert.ok(set.changed)
  assert.equal(set.status.fallback?.label, 'claude-sonnet-5-5 on Anthropic')
})

// SET-25
test('a resolved model is named model first', () => {
  assert.equal(modelLabel({ backend: 'lmstudio', modelId: 'qwen3-4b', local: true }), 'qwen3-4b')
  assert.equal(modelLabel({ backend: 'anthropic', modelId: 'claude-sonnet-5-5', local: false }), 'claude-sonnet-5-5 on Anthropic')
  assert.equal(modelLabel({ backend: 'homelab', modelId: 'm', local: false }), 'm on homelab')
  // MOD-20: a custom endpoint on this computer keeps its name.
  assert.equal(modelLabel({ backend: 'Darkbloom', modelId: 'm', local: true, entry: { where: 'remote', provider: 'Darkbloom' } }), 'm on Darkbloom')
  assert.equal(describe(null, undefined, { onlyRunning: true }), "navi can't find a running model to answer with.")
})

// SET-1, MOD-19
test('a replaced pin is named as gone in the status', () => {
  const answering = { index: 0, local: false, label: 'qwen3.6 on Darkbloom', replaced: 'qwen3.8' } as any
  assert.equal(
    describe(answering),
    'navi answers with qwen3.6 on Darkbloom (REMOTE: prompts leave this computer). The pinned qwen3.8 is gone; it serves only this model now.',
  )
})

test('a local model on two servers is one choice', async () => {
  const core = setupCore({
    load: async () => ({}),
    save: async () => {},
    env: {},
    resolve: async () => ({ chosen: null, failures: [] }),
    localModels: async () => [
      { backend: 'lmstudio', id: 'a' },
      { backend: 'ollama', id: 'a' },
    ],
    checkKey: async () => 'ok',
    fetchModels: async () => ({ ok: true, models: [] }),
    ask: async () => '',
  })
  assert.deepEqual(
    (await core.localModels(0)).map((c) => [c.value, c.label, c.detail]),
    [
      ['local:a', 'a', undefined],
      ['local', 'any local model (fastest)', undefined],
    ],
  )
})

// SET-26: every check can be cancelled; a cancelled one rejects and saves nothing.
test('cancelling a check rejects it and saves nothing', async () => {
  let open = () => {}
  const gate = { promise: new Promise<void>((r) => (open = r)), resolve: () => open() }
  const saved: Record<string, any>[] = []
  const seen: (AbortSignal | undefined)[] = []
  const core = setupCore({
    load: async () => ({ keys: { anthropic: 'k' }, custom: { box: { baseURL: 'http://box/v1' } } }),
    save: async (c) => {
      saved.push(c)
    },
    env: {},
    resolve: () => new Promise(() => {}),
    localModels: async (signal) => {
      seen.push(signal)
      return []
    },
    checkKey: async (_p, _k, signal) => {
      seen.push(signal)
      await gate.promise
      return 'ok'
    },
    fetchModels: async (_s, signal) => {
      seen.push(signal)
      return { ok: true, models: [{ id: 'm' }] }
    },
    ask: async (_o, signal) => {
      seen.push(signal)
      return new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))))
    },
  })
  const answering = { label: 'm' } as any
  const aborted = AbortSignal.abort()
  const isAbort = (e: any) => e?.name === 'AbortError'
  await assert.rejects(core.providerModels('anthropic', 0, { signal: aborted }), isAbort)
  await assert.rejects(core.customModels('box', 0, { signal: aborted }), isAbort)
  await assert.rejects(core.localModels(0, { signal: aborted }), isAbort)
  await assert.rejects(core.addCustom({ name: 'new', baseURL: 'http://new/v1' }, { signal: aborted }), isAbort)
  await assert.rejects(core.recheckLocal({ signal: aborted }), isAbort)

  // A resolution that never ends is let go when the signal aborts.
  const ctrl = new AbortController()
  const pending = core.status({ signal: ctrl.signal, launch: false })
  ctrl.abort()
  await assert.rejects(pending, isAbort)

  // A key check cancelled while it is out does not save the key, even when it is accepted.
  const k = new AbortController()
  const saving = core.saveKey('groq', 'gsk', { signal: k.signal })
  k.abort()
  gate.resolve()
  await assert.rejects(saving, isAbort)

  // The test question is cancelled, not reported as the model's failure.
  const t = new AbortController()
  const asking = core.test(answering, { signal: t.signal })
  t.abort()
  await assert.rejects(asking, isAbort)

  assert.equal(saved.length, 0)
  assert.ok(seen.length && seen.every((s) => s?.aborted))
})

test('a provider with no key has no models to list', async () => {
  const f = fake([])
  const list = await f.core.providerModels('mistral', 0)
  assert.ok(!list.ok && /no key/.test(list.message))
})

// SET-17
test('setting a slot keeps later links', () => {
  assert.deepEqual(setSlotIn(['a', 'b', 'c'], 0, 'x'), ['x', 'b', 'c'])
  assert.deepEqual(setSlotIn(['a', 'b', 'c'], 1, 'x'), ['a', 'x', 'c'])
  assert.deepEqual(setSlotIn(['a'], 1, 'x'), ['a', 'x'])
})

test('clearing the fallback, or a primary equal to it, drops it', () => {
  assert.deepEqual(setSlotIn(['a', 'b'], 1, null), ['a'])
  assert.deepEqual(setSlotIn(['a', 'b'], 0, 'b'), ['b'])
  assert.deepEqual(setSlotIn(['a', 'qwen3:4b'], 0, 'local:qwen3:4b'), ['local:qwen3:4b'])
  assert.deepEqual(setSlotIn(['local', 'x/y'], 0, 'openrouter:x/y'), ['openrouter:x/y'])
})

test('an unset chain is the default, spelled out', () => {
  assert.deepEqual(links(undefined), ['local'])
  assert.deepEqual(links('best, x/y'), ['best', 'x/y'])
})

test('each link reads as words', () => {
  assert.equal(labelFor('remote'), 'any free OpenRouter model')
  assert.equal(labelFor('x/y'), 'x/y on OpenRouter')
  assert.equal(labelFor('google:gemini-3.8-flash'), 'gemini-3.8-flash on Google Gemini')
  assert.equal(labelFor('box:m', ['box']), 'm on box')
  assert.equal(labelFor('local:qwen/qwen3-4b'), 'qwen/qwen3-4b on this computer')
  assert.equal(labelFor('best'), 'the largest local model')
})

// SET-12
test('EOF leaves without writing', async () => {
  const f = fake([null])
  assert.equal(await runSetup(f.d), 1)
  assert.equal(f.saved.length, 0)
})

test('EOF while typing a key leaves without writing', async () => {
  const f = fake([row('OpenAI'), null])
  assert.equal(await runSetup(f.d), 1)
  assert.equal(f.saved.length, 0)
})

// SET-9, SET-10
test('saving keeps other fields and writes mode 0600', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'navi-setup-'))
  await writeFile(join(dir, 'config.json'), JSON.stringify({ approve: 'judge', keys: { other: 'x' } }))
  const config = await loadConfig(dir)
  await saveConfig({ ...config, keys: { ...config.keys, openrouter: 'k' } }, dir)
  const back = JSON.parse(await readFile(join(dir, 'config.json'), 'utf8'))
  assert.deepEqual(back, { approve: 'judge', keys: { other: 'x', openrouter: 'k' } })
  assert.equal((await stat(join(dir, 'config.json'))).mode & 0o777, 0o600)
})

test('the core changes only the fields it sets', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'navi-setup-'))
  await writeFile(join(dir, 'config.json'), JSON.stringify({ approve: 'ask', web_search: false, model: ['best'] }))
  const core = setupCore({ ...realDeps(dir), checkKey: async () => 'ok' })
  assert.ok((await core.saveKey('groq', 'gsk-1')).ok)
  const back = JSON.parse(await readFile(join(dir, 'config.json'), 'utf8'))
  assert.deepEqual(back, { approve: 'ask', web_search: false, model: ['best'], keys: { groq: 'gsk-1' } })
})

test('a config that is not JSON stops setup without overwriting it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'navi-setup-'))
  await writeFile(join(dir, 'config.json'), '{ not json')
  const out: string[] = []
  const d: SetupDeps = { ask: async () => null, askSecret: async () => null, print: (s) => out.push(s), core: setupCore(realDeps(dir)) }
  assert.equal(await runSetup(d), 1)
  assert.match(out.join('\n'), /not valid JSON/)
  assert.equal(await readFile(join(dir, 'config.json'), 'utf8'), '{ not json')
})

test('a missing config loads as empty', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'navi-setup-'))
  assert.deepEqual(await loadConfig(dir), {})
})

// SET-6: the key is read without echo.
test('a secret answer is read but not echoed', async () => {
  let shown = ''
  const output = new Writable({
    write: (c, _e, cb) => {
      shown += c
      cb()
    },
  })
  const line = makeLine({ input: Readable.from(['sk-or-secret\n']), output })
  assert.equal(await line.ask('key: ', { secret: true }), 'sk-or-secret')
  line.close()
  assert.ok(!shown.includes('sk-or-secret'))
})

// SET-29
test('with nothing answering, leaving says navi cannot answer, and each section says what it is', async () => {
  const f = fake([''])
  assert.equal(await runSetup(f.d), 1)
  assert.match(f.out(), /On this computer \(nothing running now\)[\s\S]*Help getting a model +LM Studio or Ollama/)
  assert.match(f.out(), /Your own server, any that speaks the OpenAI API/)
  assert.ok(f.out().includes(`No model yet, so navi can't answer. ${CLI_NEXT_STEP}`), f.out())
  // Something answering keeps the plain words.
  const ok = fake([''], { local: ['qwen3-4b'] })
  await runSetup(ok.d)
  assert.doesNotMatch(ok.out(), /No model yet/)
})

// SET-31
test('an empty model list says why: the only model is already the model, or there are none', async () => {
  const custom = { homelab: { baseURL: 'http://box/v1' } }
  const f = fake(['b', row('homelab'), '', ''], { config: { model: ['homelab:m1'], custom }, endpoints: { 'http://box/v1': ['m1'] } })
  await runSetup(f.d)
  assert.match(f.out(), /homelab serves only m1, and that is already the model\. A backup has to be a different model/)
  assert.doesNotMatch(f.out(), /Models on homelab:/)

  const g = fake([row('homelab'), '', ''], { config: { custom }, endpoints: { 'http://box/v1': [] } })
  await runSetup(g.d)
  assert.match(g.out(), /homelab lists no models right now/)

  const h = fake([row('homelab'), '', ''], { config: { custom }, endpoints: { 'http://box/v1': ['m1'] } })
  await runSetup(h.d)
  assert.match(h.out(), /Models on homelab:\n\s+1  m1/)
})

// SET-32: a prompt with a newline is redrawn over the line above it.
test('every question reaches the line editor as one line', async () => {
  const f = fake(['b', '', row('homelab'), '', ''], { config: { custom: { homelab: { baseURL: 'http://box/v1' } } }, endpoints: { 'http://box/v1': ['m1'] } })
  const prompts: string[] = []
  const ask = f.d.ask
  f.d.ask = async (p) => (prompts.push(p), ask(p))
  await runSetup(f.d)
  assert.ok(prompts.length >= 4, prompts.join('|'))
  assert.ok(prompts.every((p) => !p.includes('\n')), prompts.join('|'))
  assert.match(f.out(), /Models on homelab:\n\s+1  m1\n\n/)
})

const BOTH = { claude: { installed: true, loggedIn: true }, codex: { installed: true, loggedIn: true } }

// SET-36: near the top, after this computer, and only those on PATH
test('Claude and Codex are offered after this computer, only when installed', async () => {
  const f = fake([''], { clis: { claude: { installed: true, loggedIn: true }, codex: { installed: false, loggedIn: false } } })
  await runSetup(f.d)
  const out = f.out()
  assert.match(out, /With your Claude or ChatGPT subscription\n\s+\d+  Claude\s+your Claude Code login/)
  assert.doesNotMatch(out, /Codex/)
  assert.ok(out.indexOf('On this computer') < out.indexOf('With your Claude or ChatGPT subscription'))
  assert.ok(out.indexOf('With your Claude or ChatGPT subscription') < out.indexOf('With your API key'))
  const none = fake([''], {})
  await runSetup(none.d)
  assert.doesNotMatch(none.out(), /subscription|Claude Code/)
})

// SET-37, SET-17: no key, no URL; the bare id is saved
test('choosing Claude saves the bare id and asks it the test question', async () => {
  const f = fake([row('Claude'), ''], { clis: BOTH })
  assert.equal(await runSetup(f.d), 0)
  assert.deepEqual(f.config().model, ['claude'])
  assert.match(f.out(), /The model is now Claude Code's default model \(was any local model \(fastest\)\)/)
  assert.match(f.out(), /navi answers with Claude Code's default model \(REMOTE: prompts leave this computer\)/)
  assert.match(f.out(), /It answered the test question: Hello there!/)
  assert.deepEqual(f.runs, [])
})

// SET-37: a backup through b
test('Codex can be the backup', async () => {
  const f = fake(['b', row('Codex'), ''], { local: ['qwen3-4b'], clis: BOTH })
  await runSetup(f.d)
  assert.deepEqual(f.config().model, ['local', 'codex'])
})

// SET-39: Enter never picks one, even with nothing on this computer
test('Enter leaves without a model, never on Claude or Codex', async () => {
  const f = fake([''], { clis: BOTH })
  assert.equal(await runSetup(f.d), 1)
  assert.equal(f.saved.length, 0)
  assert.equal(f.config().model, undefined)
})

// SET-38: not logged in, the login runs on the terminal, then setup carries on
test('a command not logged in is logged in from setup, then chosen', async () => {
  const f = fake([row('Codex'), ''], { clis: { codex: { installed: true, loggedIn: false } }, loginWorks: true })
  assert.equal(await runSetup(f.d), 0)
  assert.match(f.out(), /Codex\s+your ChatGPT login, not logged in yet/)
  assert.deepEqual(f.runs, [['codex', 'login']])
  assert.match(f.out(), /Running `codex login`/)
  assert.match(f.out(), /Logged in to Codex\./)
  assert.deepEqual(f.config().model, ['codex'])
})

// SET-38: a login that did not take sets nothing and asks for another model
test('a login that fails sets nothing and asks again', async () => {
  const f = fake([row('Claude'), ''], { clis: { claude: { installed: true, loggedIn: false } }, loginWorks: false })
  assert.equal(await runSetup(f.d), 1)
  assert.deepEqual(f.runs, [['claude', 'auth', 'login']])
  assert.match(f.out(), /Claude Code still isn't logged in, so Claude wasn't set\. Choose another model/)
  assert.equal(f.saved.length, 0)
  // The list is shown again after it.
  assert.ok(f.out().lastIndexOf('Choose the model navi answers with:') > f.out().indexOf("still isn't logged in"))
})

// SET-37, SET-9, SET-10: written to the file as the bare id
test('the pick is written to the config file as claude', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'navi-setup-cli-'))
  await writeFile(join(dir, 'config.json'), JSON.stringify({ model: ['local'], keep: 1 }))
  const core = setupCore({ ...realDeps(dir), resolve: async () => ({ chosen: null, failures: [] }) })
  await core.setSlot(0, 'claude')
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'config.json'), 'utf8')), { model: ['claude'], keep: 1 })
  await core.setSlot(1, 'codex')
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'config.json'), 'utf8')).model, ['claude', 'codex'])
})

// MOD-60, MOD-15
test('claude and codex links in words, and not a custom endpoint name', () => {
  assert.equal(labelFor('claude'), "Claude Code's default model")
  assert.equal(labelFor('claude:default'), "Claude Code's default model")
  assert.equal(labelFor('claude:sonnet'), 'sonnet on Claude Code')
  assert.equal(labelFor('codex:gpt-6-luna'), 'gpt-6-luna on Codex')
  assert.equal(modelLabel({ backend: 'codex', modelId: 'default', local: false }), "Codex's default model")
  assert.match(setupCore({} as CoreDeps).checkCustomName('claude')!, /taken by Claude Code/)
  assert.match(setupCore({} as CoreDeps).checkCustomName('codex')!, /taken by Codex/)
})

// SET-40 to SET-47: the arrow-key picker, driven by keys.

/** The screen without styling. */
const plain = (s: string) => s.replace(/\x1b\[[\d;?]*[A-Za-z]/g, '')

// SET-40, SET-41
test('the picker starts on the current row; Down, Down, Enter picks two rows below it', async () => {
  const kb = keyboard(['down', 'down', 'enter', 'escape'])
  const f = fake([], { config: { model: ['local:a'] }, local: ['a', 'b'] }, kb)
  assert.equal(await runSetup(f.d), 0)
  assert.deepEqual(f.config().model, ['local'])
  // The selected row: the marker, then the row in bold reverse video, its marks kept.
  assert.ok(kb.raw().includes('\x1b[1m❯ \x1b[0m\x1b[1;7m 1  a  (current)\x1b[0m'), kb.raw())
  assert.ok(kb.raw().includes('\n   2  b\n'))
  // SET-44: collapsed to the title and the answer, dim.
  assert.ok(kb.raw().includes('\x1b[2mChoose the model navi answers with: any local model (fastest)\x1b[0m'))
  assert.match(kb.screen(), /^Choose the model navi answers with: any local model \(fastest\)$/m)
  assert.doesNotMatch(plain(kb.screen()), /^\s+2  b$/m)
  // SET-47: the numbered question is not asked.
  assert.doesNotMatch(f.out(), /Number, /)
  assert.deepEqual([kb.state.opened, kb.state.open], [kb.state.closed, false])
})

// SET-41: wrapping, headings skipped, j/k and ^P/^N
test('moving wraps around the list and never lands on a heading', async () => {
  const kb = keyboard(['up', 'enter', 'escape'])
  const f = fake([], { config: { model: ['local:a'] }, local: ['a', 'b'] }, kb)
  await runSetup(f.d)
  // Up from the first row is the last: Add a server, past the headings.
  assert.match(kb.screen(), /^Choose the model navi answers with: Add a server$/m)

  const g = fake([], { config: { model: ['local:a'] }, local: ['a', 'b'] }, keyboard(['j', 'ctrl-n', 'k', 'enter', 'escape']))
  await runSetup(g.d)
  assert.deepEqual(g.config().model, ['local:b'])
  // From the last local model, Down is the first provider, not its heading.
  const h = fake([null], { config: { model: ['local:a'] }, local: ['a'] }, keyboard(['down', 'down', 'enter']))
  await runSetup(h.d)
  assert.match(h.out(), /Create a key at .*openai/)
})

// SET-41: a number picks at once when no longer one could match
test('digits pick by number', async () => {
  const kb = keyboard(['2', 'escape'])
  const f = fake([], { local: ['a', 'b'] }, kb)
  await runSetup(f.d)
  assert.deepEqual(f.config().model, ['local:b'])
})

// SET-42, SET-43
test('typing filters a long model list live, Esc clears the filter, and the list scrolls', async () => {
  const many = Array.from({ length: 40 }, (_, i) => `model-${String(i).padStart(2, '0')}`)
  const kb = keyboard(['enter', 'z', 'z', 'escape', 's', 'p', 'e', 'x', 'backspace', 'c', 'enter', 'escape'], terminal(20))
  const f = fake([], { config: { model: ['homelab:model-00'], custom: { homelab: { baseURL: 'http://box/v1' } } }, endpoints: { 'http://box/v1': [...many, 'special-one'] } }, kb)
  // To homelab: the current provider is marked, and starts selected.
  await runSetup(f.d)
  assert.deepEqual(f.config().model, ['homelab:special-one'])
  const raw = plain(kb.raw())
  assert.match(raw, /Filter: zz/)
  assert.match(raw, /nothing matches/)
  assert.match(raw, /Esc to clear the filter/)
  assert.match(raw, /Filter: spex/)
  assert.match(raw, /Filter: spec\b/)
  assert.match(raw, /Filter: type to search/)
  // Taller than the terminal: a window of it, with how many are below.
  assert.match(raw, /↓ \d+ more/)
  assert.doesNotMatch(f.out(), /text to search/)

  // No frame is taller than the terminal, and the selected row stays in it.
  const small = keyboard([...Array(25).fill('down'), 'enter'], terminal(10))
  assert.equal(await pickList(small.keys, { title: 'T', rows: many.map((label) => ({ label })), filter: true, leave: 'go back' }), 25)
  const frames = small.raw().split(/\r(?:\x1b\[\d+A)?\x1b\[J/).filter(Boolean)
  for (const drawn of frames) assert.ok(drawn.split('\n').length <= 9, drawn)
  const last = plain(frames.at(-2)!)
  assert.match(last, /↑ \d+ more/)
  assert.match(last, /❯ 26  model-25/)
})

// SET-45
test('y/N is Yes and No on one line: arrows toggle, y and n answer at once, Enter takes the selection', async () => {
  const custom = { homelab: { baseURL: 'http://box/v1' }, spare: { baseURL: 'http://spare/v1' } }
  const config = { model: ['local', 'homelab:m1'], custom }
  // End is Remove a server; Down to spare.
  const no = keyboard(['end', 'enter', 'down', 'enter', 'enter', 'escape'])
  const f = fake([], { config }, no)
  await runSetup(f.d)
  assert.deepEqual(Object.keys(f.config().custom), ['homelab', 'spare'])
  assert.ok(no.raw().includes('Remove spare?  Yes  \x1b[1;7mNo\x1b[0m'), no.raw())
  assert.match(no.screen(), /^Remove spare\? No$/m)

  const yes = keyboard(['end', 'enter', 'down', 'enter', 'left', 'enter', 'escape'])
  const g = fake([], { config }, yes)
  await runSetup(g.d)
  assert.ok(yes.raw().includes('Remove spare?  \x1b[1;7mYes\x1b[0m  No'))
  assert.deepEqual(Object.keys(g.config().custom), ['homelab'])
  assert.match(g.out(), /Removed spare\./)

  const y = fake([], { config }, keyboard(['end', 'enter', 'down', 'enter', 'y', 'escape']))
  await runSetup(y.d)
  assert.deepEqual(Object.keys(y.config().custom), ['homelab'])
  const esc = fake([], { config }, keyboard(['end', 'enter', 'down', 'enter', 'left', 'escape', 'escape']))
  await runSetup(esc.d)
  assert.deepEqual(Object.keys(esc.config().custom), ['homelab', 'spare'])
})

// SET-41: Esc is what Enter on an empty line was
test('Esc goes back from the backup list, and finishes from the first', async () => {
  const kb = keyboard(['b', 'escape', 'escape'])
  const f = fake([], {}, kb)
  assert.equal(await runSetup(f.d), 1)
  assert.match(plain(kb.raw()), /Choose a backup, for when the model does not answer:/)
  assert.match(plain(kb.raw()), /Esc to leave without a model/)
  assert.match(f.out(), /No model yet, so navi can't answer/)
  assert.equal(f.saved.length, 0)
})

// SET-12, SET-46: ^C leaves, and the terminal is put back even when reading fails
test('^C leaves without writing, and the keys are always closed', async () => {
  const kb = keyboard(['down', 'ctrl-c'])
  const f = fake([], { local: ['a'] }, kb)
  assert.equal(await runSetup(f.d), 0)
  assert.equal(f.saved.length, 0)
  assert.deepEqual([kb.state.opened, kb.state.closed], [1, 1])

  const broken = keyboard([])
  broken.keys.next = async () => {
    throw new Error('read failed')
  }
  await assert.rejects(pickList(broken.keys, { title: 'T', rows: [{ label: 'x' }], leave: 'go back' }), /read failed/)
  assert.deepEqual([broken.state.opened, broken.state.closed, broken.state.open], [1, 1, false])
})

// SET-44: what changed stays on screen above the list, which collapses
test('the news of a pick is printed above the next list', async () => {
  const kb = keyboard(['up', 'enter', 'escape'])
  const f = fake([], { local: ['a'] }, kb)
  await runSetup(f.d)
  assert.match(plain(kb.screen()), /The model is now a on this computer \(was any local model \(fastest\)\)\.\n.*\n.*It answered the test question: Hello there!/)
})

test('raw key input reads as key names', () => {
  assert.deepEqual(decodeKeys('\x1b[A\x1b[B\r\n\x1bOC\x1b[D\x7fx\x03\x04\x10\x0e\x1b[5~\x1b[200~ab\x1b[201~\x1b'), [
    'up', 'down', 'enter', 'right', 'left', 'backspace', 'x', 'ctrl-c', 'ctrl-d', 'ctrl-p', 'ctrl-n', 'pageup', 'a', 'b', 'escape',
  ])
})

// SET-46
test('the picker only on a terminal that can draw it', () => {
  assert.equal(canPick({}, true, true), true)
  assert.equal(canPick({ NO_COLOR: '1' }, true, true), true)
  assert.equal(canPick({}, false, true), false)
  assert.equal(canPick({}, true, false), false)
  assert.equal(canPick({ TERM: 'dumb' }, true, true), false)
  assert.equal(canPick({ NAVI_SETUP_PLAIN: '1' }, true, true), false)
})

// SET-48
test('choosing a model that answers ends setup; one that does not shows the list again', async () => {
  const f = fake([row('a'), 'never asked'], { local: ['a'] })
  assert.equal(await runSetup(f.d), 0)
  assert.equal(f.out().match(/b  a backup/g)?.length, 1, f.out())
  assert.match(f.out(), /It answered the test question: Hello there!\n.*Set up\. For a backup model later: navi setup, then b\./)
  const g = fake([row('a'), ''], { local: ['a'], askError: 'it timed out' })
  await runSetup(g.d)
  assert.equal(g.out().match(/b  a backup/g)?.length, 2, g.out())
})
