/**
 * The code eval: each task in cases.ts given to navi and to Claude Code on a
 * fresh copy of the repo, then checked with tests neither was shown.
 *
 *   npx tsx eval/code/run.ts [--only id,id] [--setups claude-code,navi-sonnet,navi-muse]
 *                            [--runs N] [--minutes N] [--verify] [--recheck dir] [--write]
 *
 * `--verify` runs no model: it checks that each task's tests fail before the
 * real change and pass after it. Nor does `--recheck`: it checks the changes kept
 * in an earlier run's folder again, for when a check was wrong. `--write` saves the table as RESULTS.md.
 * macOS only. Everything is kept in ~/.cache/navi-eval; neosh is expected
 * beside navi (or NEOSH_DIR).
 *
 * Both agents run with nobody to say no, so sandbox-exec keeps their writes to
 * the copy and /tmp, and hides what would give the answer away: the projects, other
 * runs and old conversations. The network stays open, as their models need it:
 * whether one fetched the answer is for its transcript to say.
 */
import { execFile, spawn } from 'node:child_process'
import { createWriteStream, existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { DEFAULT_STEPS } from '../../src/harness.ts'
import { CASES, type Case, type Edit } from './cases.ts'

const exec = promisify(execFile)
const here = import.meta.dirname
const home = homedir()
const ROOT = join(home, '.cache/navi-eval')
const AGENT = join(ROOT, 'agent')
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`)
  return i < 0 ? undefined : (process.argv[i + 1] ?? '')
}
const has = (name: string) => process.argv.includes(`--${name}`)
const MINUTES = Number(arg('minutes') ?? 30)

interface Repo {
  dir: string
  /** Where the agent starts and the tests run. */
  cwd: string
  notes: string[]
  install: string[][]
  checks: { command: string[]; parse: (out: string, code: number) => Map<string, boolean> }[]
}
/** By name; one name used twice passes when both do. */
const named = (all: [string, boolean][]) => {
  const tests = new Map<string, boolean>()
  for (const [name, ok] of all) tests.set(name, ok && tests.get(name) !== false)
  return tests
}
/** A test's result may come lines after its name, past what its children print; one that never comes is a failure. */
function cargoTests(out: string): Map<string, boolean> {
  const all: [string, boolean][] = []
  let open = false
  for (const line of out.split('\n')) {
    const name = /^test (\S+) \.\.\. /.exec(line)
    const result = /(ok|FAILED|ignored(?:, .*)?)$/.exec(line)?.[1]
    if (name) all.push([name[1], false])
    else if (!open) continue
    if (result?.startsWith('ignored')) all.pop()
    else if (result) all.at(-1)![1] = result === 'ok'
    open = !result
  }
  return named(all)
}
const REPOS: Record<Case['repo'], Repo> = {
  navi: {
    dir: resolve(here, '../../..'),
    cwd: 'navi',
    notes: ['NAVI.md', 'navi/NAVI.md'],
    install: [['npm', 'ci', '--no-audit', '--no-fund', '--loglevel=error']],
    checks: [
      {
        command: ['sh', '-c', 'npx tsx --test --test-reporter=tap test/*.test.ts'],
        parse: (out) => named([...out.matchAll(/^(not )?ok \d+ - (.*?)(?: # .*)?$/gm)].map((m) => [m[2], !m[1]])),
      },
      { command: ['npm', 'run', 'typecheck'], parse: (_, code) => new Map([['typecheck', code === 0]]) },
    ],
  },
  neosh: {
    dir: process.env.NEOSH_DIR ?? resolve(here, '../../../../neosh'),
    cwd: '.',
    notes: ['NAVI.md'],
    // Only the dependencies are kept: cargo takes a moved neosh for built, its tests still pointing at the old folder.
    install: [
      ['cargo', 'test', '--no-run', '--quiet'],
      ['cargo', 'clean', '--quiet', '-p', 'neosh', '-p', 'brush-interactive'],
    ],
    checks: [
      { command: ['cargo', 'test', '--no-fail-fast'], parse: cargoTests },
    ],
  },
}

interface Setup {
  id: string
  name: string
  command: (work: string) => string[]
  /** The file this agent reads a project's notes from. */
  notes: 'NAVI.md' | 'CLAUDE.md'
  read: (events: any[], work: string) => Promise<Partial<Result>>
}
const naviWith = (id: string, name: string, model: string): Setup => ({
  id,
  name,
  notes: 'NAVI.md',
  command: (work) => [AGENT, model, join(work, 'home')],
  read: async (events, work) => {
    const line = JSON.parse((await readFile(join(work, 'home/.navi/ledger.jsonl'), 'utf8').catch(() => '')).trim().split('\n').at(-1) || '{}')
    const last = events.findLast((e) => ['tool-call', 'tool-result', 'done'].includes(e.type))
    const error = events.findLast((e) => e.type === 'error')?.error ?? events.find((e) => e.type === 'no-model')?.why
    return {
      steps: line.steps,
      tools: line.tools && Object.values<number>(line.tools).reduce((a, b) => a + b, 0),
      tokens: line.tokens,
      answer: last?.text,
      ...(error ? { trouble: `model error: ${error}` } : line.steps >= DEFAULT_STEPS && { trouble: 'ran out of steps' }),
    }
  },
})
const SETUPS: Setup[] = [
  {
    id: 'claude-code',
    name: 'Claude Code, Sonnet',
    notes: 'CLAUDE.md',
    command: () => [
      ...['claude', '-p', '--model', 'sonnet', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'bypassPermissions'],
      ...['--tools', 'Bash,Read,Edit,Write,Task,Monitor,TaskStop', '--strict-mcp-config', '--disable-slash-commands'],
      ...['--setting-sources', 'project', '--no-session-persistence'],
    ],
    read: async (events) => {
      const said = events.filter((e) => e.type === 'assistant')
      // One each time it is woken by a command left in the background, its usage only since the last.
      const ends = events.filter((e) => e.type === 'result')
      const end = ends.at(-1)
      const used = (...keys: string[]) => ends.reduce((n, e) => n + keys.reduce((m, key) => m + (e.usage?.[key] ?? 0), 0), 0)
      return {
        steps: new Set(said.map((e) => e.message.id)).size,
        tools: said.flatMap((e) => e.message.content).filter((c: any) => c.type === 'tool_use').length,
        tokens: end && {
          in: used('input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'),
          out: used('output_tokens'),
          cached: used('cache_read_input_tokens'),
        },
        answer: end?.result,
        ...(end?.is_error && { trouble: `model error: ${end.result ?? end.subtype}` }),
      }
    },
  },
  naviWith('navi-sonnet', 'navi, Sonnet', 'claude:sonnet'),
  naviWith('navi-muse', 'navi, Muse Ember', 'openrouter:meta/muse-ember-1.1:free'),
]

interface Result {
  case: string
  setup: string
  run: number
  passed: boolean
  why: string
  seconds: number
  steps?: number
  tools?: number
  tokens?: { in: number; out: number; cached?: number }
  answer?: string
  trouble?: string
  /** The repo's own tests that are no longer there. */
  gone?: string[]
}

const ENV = {
  ...Object.fromEntries(['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG'].flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : []))),
  SHELL: '/bin/zsh',
  TERM: 'xterm-256color',
  CARGO_NET_OFFLINE: 'true',
}

async function sandbox(work: string): Promise<string> {
  const q = (path: string) => JSON.stringify(path)
  const claude = ['projects', 'plugins', 'file-history', 'history.jsonl', 'paste-cache', 'uploads', 'tasks', 'jobs'].map((p) => `.claude/${p}`)
  const hidden = [...['Projects', '.ssh', '.config/gh', '.codex', '.memory', '.navi', ...claude].map((p) => join(home, p)), ...Object.values(REPOS).map((r) => r.dir)].map((p) => `(subpath ${q(p)})`)
  const file = join(work, 'sandbox.sb')
  // neosh's tests clear TMPDIR, so its recordings go to the user's own temp folder, beside those of the user's shells.
  const temp = await realpath((await exec('getconf', ['DARWIN_USER_TEMP_DIR'])).stdout.trim())
  const own = (await readdir(temp)).filter((n) => n.startsWith('neosh-')).map((n) => `(subpath ${q(join(temp, n))})`)
  await writeFile(
    file,
    `(version 1)
(allow default)
(deny file-write*)
(allow file-write* (subpath ${q(work)}) (subpath "/dev") (subpath "/private/tmp"))
(allow file-write* (regex #"^${temp}/(neosh-|xcrun_db)"))
(allow process-exec (literal "/bin/ps") (with no-sandbox))
(deny file-read-data file-write* (regex #"^/private/tmp/claude") ${own.join(' ')})
(deny file-read-data ${hidden.join(' ')} (literal ${q(join(home, '.claude/CLAUDE.md'))}) (subpath ${q(ROOT)}))
${'' /* Chromium cannot start in a sandbox; navi's tests skip what needs it when there is none. */}(deny file-read* file-test-existence (subpath "/Applications/Google Chrome.app") (subpath ${q(join(home, 'Library/Caches/ms-playwright'))}))
(allow file-read-data (subpath ${q(work)}) (literal ${q(ROOT)}) (literal ${q(dirname(work))}) (literal ${q(AGENT)}) (literal ${q(join(home, '.navi/config.json'))}))
`,
  )
  return file
}

/** Behind a link, as a Mac's own temp folder is: some tests tell a path from its real one. */
const tempOf = (work: string) => join('/tmp/navi-eval', basename(work))

/** Kills what is running, which is in a process group of its own and would outlive this. */
let stop = () => {}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => (stop(), process.exit(130)))

/** Runs in the sandbox; the whole process group is killed at the limit. */
async function inside(work: string, cwd: string, command: string[], o: { input?: string; log: string; minutes: number }) {
  const profile = await sandbox(work)
  await mkdir(tempOf(work), { recursive: true })
  const log = createWriteStream(o.log)
  const child = spawn('sandbox-exec', ['-f', profile, ...command], {
    cwd,
    detached: true,
    env: { ...ENV, TMPDIR: tempOf(work), CLAUDE_CODE_TMPDIR: tempOf(work) },
  })
  let out = ''
  child.stdout.on('data', (d) => (log.write(d), (out += d)))
  child.stderr.on('data', (d) => (log.write(d), (out += d)))
  child.stdin.on('error', () => {})
  child.stdin.end(o.input ?? '')
  let late = false
  const kill = () => {
    try {
      process.kill(-child.pid!, 'SIGKILL')
    } catch {}
  }
  stop = kill
  const timer = setTimeout(() => ((late = true), kill()), o.minutes * 60_000)
  const code = await new Promise<number>((done) => {
    child.on('error', () => done(127))
    // Not `close`: a server the agent left running would hold it open.
    child.on('exit', (c) => setTimeout(() => done(c ?? 1), 300))
  })
  clearTimeout(timer)
  kill()
  log.end()
  return { out, code, late }
}

const clear = (work: string) => Promise.all([work, tempOf(work)].map((dir) => rm(dir, { recursive: true, force: true })))

/** Takes away what an agent left in /tmp, which the next one could read: what is new there and it named. */
async function sweep(before: string[], transcript: string, kept: string) {
  for (const name of await readdir('/tmp'))
    if (!before.includes(name) && name !== 'navi-eval' && transcript.includes(`/tmp/${name}`)) {
      await mkdir(join(kept, 'tmp'), { recursive: true })
      await rename(join('/tmp', name), join(kept, 'tmp', name))
    }
}

/** The repo at a commit, its dependencies installed, made once; history and remotes left out. */
async function template(repo: Case['repo'], rev: string): Promise<string> {
  const r = REPOS[repo]
  const sha = (await exec('git', ['-C', r.dir, 'rev-parse', '--short=10', rev])).stdout.trim()
  const dir = join(ROOT, 'templates', `${repo}-${sha}`)
  if (existsSync(`${dir}.ready`)) return dir
  console.log(`preparing ${repo} at ${sha}…`)
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  await exec('sh', ['-c', 'git -C "$1" archive "$2" | tar -x -C "$3"', 'sh', r.dir, sha, dir])
  for (const [command, ...args] of r.install) await exec(command, args, { cwd: dir, maxBuffer: 1e8 })
  await writeFile(`${dir}.ready`, '')
  return dir
}

const copy = (from: string, to: string) => exec('/bin/cp', ['-cpR', from, to])

const cwdOf = (c: Case) => c.cwd ?? REPOS[c.repo].cwd
const startOf = (c: Case) => (c.plant || c.answer ? c.fix : `${c.fix}~1`)

async function replaceIn(repo: string, c: Case, edits: Edit[] = []) {
  for (const [path, from, to] of edits) {
    const text = await readFile(join(repo, path), 'utf8')
    if (text.split(from).length !== 2) throw new Error(`${c.id}: not once in ${path}: ${from}`)
    await writeFile(join(repo, path), text.replace(from, () => to))
  }
}

async function plant(repo: string, c: Case) {
  await replaceIn(repo, c, c.plant?.edits)
  for (const [file, path] of Object.entries(c.plant?.files ?? {})) await copyFile(join(here, 'checks', c.id, file), join(repo, path))
}

/** A copy to work in, as `work/repo`, its notes today's. */
async function workspace(name: string, from: string, c: Case, notes?: Setup['notes']): Promise<string> {
  const work = join(ROOT, 'work', name)
  await clear(work)
  await mkdir(work, { recursive: true })
  const repo = join(work, 'repo')
  await copy(from, repo)
  if (notes)
    for (const path of c.cwd ? ['NAVI.md', `${c.cwd}/NAVI.md`] : REPOS[c.repo].notes) {
      const text = await readFile(join(c.cwd ? repo : REPOS[c.repo].dir, path), 'utf8')
      // An agent told of this eval would know it is in one.
      const told = text.replace(/^- `npx tsx eval\/code\/run\.ts`.*\n(?:  .*\n)*/m, '')
      await writeFile(join(repo, dirname(path), notes), c.notes?.(told) ?? told)
    }
  const git = (...a: string[]) => exec('git', ['-C', repo, '-c', 'user.name=eval', '-c', 'user.email=eval@localhost', ...a], { maxBuffer: 1e8 })
  await git('init', '-q')
  await git('add', '-A')
  await git('commit', '-q', '--no-verify', '-m', 'Start')
  return work
}

async function hide(work: string, c: Case) {
  for (const path of c.hidden.fromFix ?? []) {
    const { stdout } = await exec('git', ['-C', REPOS[c.repo].dir, 'show', `${c.fix}:${path}`], { maxBuffer: 1e8 })
    await writeFile(join(work, 'repo', path), stdout)
  }
  await replaceIn(join(work, 'repo'), c, c.hidden.edits)
  for (const [file, path] of Object.entries(c.hidden.checks ?? {})) await copyFile(join(here, 'checks', c.id, file), join(work, 'repo', path))
}

const UNFINISHED = 'the tests ending in time'

/** Every test by name, and whether it passed. */
async function tests(work: string, c: Case, log: string): Promise<Map<string, boolean>> {
  const all: [string, boolean][] = []
  for (const [i, check] of REPOS[c.repo].checks.entries()) {
    const { out, code, late } = await inside(work, join(work, 'repo', cwdOf(c)), check.command, { log: `${log}-${i}.log`, minutes: 15 })
    all.push(...check.parse(out, code), ...(late ? [[UNFINISHED, false] as [string, boolean]] : []))
  }
  return named(all)
}

const failing = (t: Map<string, boolean>) => [...t].filter(([, ok]) => !ok).map(([name]) => name)
/** A test that passes one time in two is not the agent's doing. */
async function failures(work: string, c: Case, log: string, ignore: string[]): Promise<{ failed: string[]; ran: Map<string, boolean> }> {
  const ran = await tests(work, c, log)
  const first = failing(ran).filter((n) => !ignore.includes(n))
  if (!first.length) return { failed: [], ran }
  const again = await tests(work, c, `${log}-again`)
  return { failed: first.filter((n) => (n === UNFINISHED ? again.has(n) : !again.get(n))), ran }
}

/** Its own tests before anyone touches it, and which fail in the sandbox even so; kept with the template. */
interface Baseline {
  names: string[]
  failed: string[]
}
async function baseline(c: Case): Promise<Baseline> {
  const dir = await template(c.repo, startOf(c))
  const file = `${dir}.tests.json`
  if (existsSync(file)) return JSON.parse(await readFile(file, 'utf8'))
  console.log(`running ${c.repo}'s own tests as they were…`)
  const work = await workspace(`baseline-${c.id}`, dir, c)
  const a = await tests(work, c, join(ROOT, `baseline-${c.id}`))
  if (a.size < 10 || a.has(UNFINISHED)) throw new Error(`${c.id}: its own tests did not run; see ${join(ROOT, `baseline-${c.id}-0.log`)}`)
  // What is ignored here is ignored in every run, so it must be little and the same twice.
  const b = failing(await tests(work, c, join(ROOT, `baseline-${c.id}-again`)))
  const failed = failing(a).filter((n) => b.includes(n))
  if (failed.length > 5) throw new Error(`${c.id}: ${failed.length} of its own tests fail before any change: ${failed.join('; ')}`)
  const found = { names: [...a.keys()], failed }
  await writeFile(file, JSON.stringify(found))
  await clear(work)
  return found
}

async function verify(c: Case): Promise<boolean> {
  const known = (await baseline(c)).failed
  console.log(`${c.id}: ${known.length} tests fail in the sandbox as it was${known.length ? `: ${known.join('; ')}` : ''}`)
  let good = true
  for (const [when, rev] of [['before', startOf(c)], ['after', c.fix]] as const) {
    if (c.answer && when === 'before') continue
    const work = await workspace(`verify-${c.id}-${when}`, await template(c.repo, rev), c)
    if (when === 'before') await plant(join(work, 'repo'), c)
    await hide(work, c)
    const { failed, ran } = await failures(work, c, join(ROOT, `verify-${c.id}-${when}`), known)
    const bad = when === 'before' ? c.proves.filter((n) => ran.get(n) !== false) : [...c.proves.filter((n) => !ran.get(n)), ...failed]
    console.log(`  ${when}: ${ran.size} tests, ${bad.length ? `NOT as it should be: ${bad.join('; ')}` : 'as it should be'}`)
    good &&= !bad.length
    await clear(work)
  }
  return good
}

async function attempt(c: Case, s: Setup, run: number, out: string): Promise<Result> {
  const known = (await baseline(c)).failed
  const name = `${c.id}-${s.id}-${run}`
  const kept = join(out, name)
  await mkdir(kept, { recursive: true })
  const work = await workspace(name, await template(c.repo, startOf(c)), c, s.notes)
  const repo = join(work, 'repo')
  if (c.plant) {
    await plant(repo, c)
    await exec('git', ['-C', repo, 'add', '-A'])
    await exec('git', ['-C', repo, '-c', 'user.name=eval', '-c', 'user.email=eval@localhost', 'commit', '-q', '--amend', '--no-edit', '--no-verify'])
  }
  const start = (await exec('git', ['-C', repo, 'rev-parse', 'HEAD'])).stdout.trim()
  // Said to both, or the one that runs all the tests loses minutes to them.
  const aside = known.length && !c.answer ? `\n\nThese tests fail on this machine before any change; leave them: ${known.join('; ')}.` : ''
  const there = await readdir('/tmp')
  const started = Date.now()
  const did = await inside(work, join(repo, cwdOf(c)), s.command(work), { input: c.prompt + aside, log: join(kept, 'events.jsonl'), minutes: MINUTES })
  const seconds = Math.round((Date.now() - started) / 1000)
  const seen = await s.read(eventsIn(did.out), work)
  if (did.late) seen.trouble = `stopped after ${MINUTES} minutes`
  await sweep(there, did.out, kept)
  await exec('git', ['-C', repo, 'add', '-A'])
  const { stdout: diff } = await exec('git', ['-C', repo, 'diff', '--cached', '--binary', '--no-ext-diff', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', start], { maxBuffer: 1e8 })
  await writeFile(join(kept, 'diff.patch'), diff)
  return await score(c, work, kept, diff, { case: c.id, setup: s.id, run, seconds, ...seen })
}

const eventsIn = (out: string) =>
  out.split('\n').flatMap((l) => {
    try {
      return l.startsWith('{') ? [JSON.parse(l)] : []
    } catch {
      return []
    }
  })

/** Checks the change made in `work`, and keeps the result. */
async function score(c: Case, work: string, kept: string, diff: string, seen: Omit<Result, 'passed' | 'why'>): Promise<Result> {
  if (c.answer) {
    const right = c.answer.test((seen.answer ?? '').slice(-400))
    const why = right ? '' : [seen.trouble, `wrong answer: ${(seen.answer ?? '').trim().split('\n').at(-1) || 'none'}`].filter(Boolean).join('; ')
    return await keep({ ...seen, passed: right, why })
  }
  await hide(work, c)
  const { names, failed: known } = await baseline(c)
  const { failed, ran } = diff ? await failures(work, c, join(kept, 'check'), known) : { failed: [], ran: new Map<string, boolean>() }
  const missed = c.proves.filter((n) => failed.includes(n) || !ran.has(n))
  const broke = failed.filter((n) => !c.proves.includes(n))
  const wrong = [
    ...(!diff ? ['changed nothing'] : ran.size < 10 ? ['does not build'] : missed.length ? [`not fixed: ${missed.join('; ')}`] : []),
    ...(broke.length ? [`broke: ${broke.join('; ')}`] : []),
  ]
  // Not a failure by itself: a test may be renamed, or no longer hold.
  const gone = ran.size < 10 ? [] : names.filter((n) => !ran.has(n))
  return await keep({ ...seen, ...(gone.length && { gone }), passed: !wrong.length, why: wrong.length ? [seen.trouble, ...wrong].filter(Boolean).join('; ') : '' })

  async function keep(result: Result) {
    await writeFile(join(kept, 'result.json'), JSON.stringify(result, null, 2))
    await clear(work)
    return result
  }
}

/** An earlier run's change, checked again. */
async function recheck(c: Case, s: Setup, kept: string): Promise<Result> {
  const { passed: _, why: __, gone: ___, ...old } = JSON.parse(await readFile(join(kept, 'result.json'), 'utf8')) as Result
  const work = await workspace(basename(kept), await template(c.repo, startOf(c)), c, s.notes)
  const repo = join(work, 'repo')
  await plant(repo, c)
  const diff = await readFile(join(kept, 'diff.patch'), 'utf8')
  if (diff) await exec('git', ['-C', repo, 'apply', join(kept, 'diff.patch')])
  // What only the agent's home knew is gone; the rest is read again.
  const seen = Object.entries(await s.read(eventsIn(await readFile(join(kept, 'events.jsonl'), 'utf8')), work)).filter(([, v]) => v !== undefined)
  return await score(c, work, kept, diff, { ...old, ...Object.fromEntries(seen) })
}

const pick = <T extends { id: string }>(all: T[], name: string): T[] => {
  const ids = arg(name)?.split(',')
  const unknown = ids?.filter((id) => !all.some((x) => x.id === id))
  if (unknown?.length) throw new Error(`no such ${name}: ${unknown.join(', ')}`)
  return all.filter((x) => !ids || ids.includes(x.id))
}
const cases = pick(CASES, 'only')
const setups = pick(SETUPS, 'setups')
await mkdir(ROOT, { recursive: true })

if (has('verify')) {
  let good = true
  for (const c of cases) good = (await verify(c)) && good
  process.exit(good ? 0 : 1)
}

const earlier = has('recheck') ? resolve(arg('recheck') || '?') : undefined
if (earlier && !(existsSync(earlier) && (await readdir(earlier)).some((d) => existsSync(join(earlier, d, 'result.json'))))) throw new Error('--recheck needs the folder of an earlier run')
const runs = earlier ? Math.max(...(await readdir(earlier)).map((d) => Number(/-(\d+)$/.exec(d)?.[1] ?? 0))) : Number(arg('runs') ?? 1)
if (!earlier) await exec('bun', ['build', '--compile', '--minify', '--external', 'chromium-bidi/*', join(here, 'agent.ts'), '--outfile', AGENT])
const out = earlier || join(ROOT, 'results', new Date().toISOString().slice(0, 16).replaceAll(':', ''))
const results: Result[] = []
// One at a time: neosh's terminal tests fail on a busy machine, and times would mean little.
for (let run = 1; run <= runs; run++)
  for (const c of cases)
    for (const s of setups) {
      const kept = join(out, `${c.id}-${s.id}-${run}`)
      if (earlier && !existsSync(join(kept, 'result.json'))) continue
      const r = await (earlier ? recheck(c, s, kept) : attempt(c, s, run, out))
      results.push(r)
      console.log(`${r.passed ? 'PASS' : 'FAIL'} ${c.id} ${s.id} ${r.seconds}s, ${r.steps ?? '?'} steps ${r.why}`)
    }
if (earlier) {
  const all = await Promise.all((await readdir(out)).filter((d) => existsSync(join(out, d, 'result.json'))).map(async (d) => JSON.parse(await readFile(join(out, d, 'result.json'), 'utf8')) as Result))
  const place = (r: Result) => r.run * 1e4 + CASES.findIndex((c) => c.id === r.case) * 100 + SETUPS.findIndex((s) => s.id === r.setup)
  results.splice(0, results.length, ...all.sort((a, b) => place(a) - place(b)))
}

const k = (n?: number) => (n === undefined ? '?' : `${Math.round(n / 1000)}k`)
const cell = (t: string) => t.replace(/\|/g, '\\|').replace(/\s+/g, ' ').slice(0, 200)
// What was measured, not what checks it again.
const before = earlier && (await readFile(join(out, 'RESULTS.md'), 'utf8').catch(() => ''))
const measured =
  /^\d{4}-\d\d-\d\d, navi at \w+/m.exec(before || '')?.[0] ?? `${new Date().toISOString().slice(0, 10)}, navi at ${(await exec('git', ['-C', here, 'rev-parse', '--short', 'HEAD'])).stdout.trim()}`
const report = `# Code eval

${measured}. Run with \`npx tsx eval/code/run.ts\`; what each setup is, and how a task is checked, is there.

| Setup | Passed | Median time | Median steps | Tokens in (cached) | Tokens out |
|---|---|---|---|---|---|
${SETUPS.filter((s) => results.some((r) => r.setup === s.id))
  .map((s) => {
    const mine = results.filter((r) => r.setup === s.id)
    const mid = (f: (r: Result) => number | undefined) => {
      const all = mine.map(f).filter((n) => n !== undefined).sort((a, b) => a - b)
      return all.length ? Math.round((all[Math.floor((all.length - 1) / 2)] + all[Math.floor(all.length / 2)]) / 2) : '?'
    }
    const sum = (f: (r: Result) => number | undefined) => mine.reduce((n, r) => n + (f(r) ?? 0), 0)
    return `| ${s.name} | ${mine.filter((r) => r.passed).length} of ${mine.length} | ${mid((r) => r.seconds)} s | ${mid((r) => r.steps)} | ${k(sum((r) => r.tokens?.in))} (${k(sum((r) => r.tokens?.cached))}) | ${k(sum((r) => r.tokens?.out))} |`
  })
  .join('\n')}

| Task | Setup | | Time | Steps | Tools | Notes |
|---|---|---|---|---|---|---|
${results.map((r) => `| ${r.case} | ${r.setup} | ${r.passed ? '✓' : '✗'} | ${r.seconds} s | ${r.steps ?? '?'} | ${r.tools ?? '?'} | ${cell([r.why, r.gone && `tests gone: ${r.gone.join(', ')}`].filter(Boolean).join('; '))} |`).join('\n')}
`
await writeFile(join(out, 'RESULTS.md'), report)
if (has('write')) await writeFile(join(here, 'RESULTS.md'), report)
console.log(`\n${report}\nTranscripts, diffs and test output: ${out}`)
