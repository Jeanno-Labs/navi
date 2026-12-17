import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'

/** Runs the model's shell commands, and holds those left running (TL-50 to TL-55). */

const MAX_OUTPUT = 8000
/** In seconds (TL-50). */
export const SHELL_TIMEOUT = 120
export const LONGEST = 600
/** A command that fails at once is better said than left running. */
const EARLY = 1
/** Held in memory until the command ends. */
const MOST_PRINTED = 50 * 1024 * 1024
const MOST_RUNNING = 8

/** TL-51 */
function ends(s: string, room: number): string {
  if (s.length <= room) return s
  const start = Math.floor(room / 4)
  return `${s.slice(0, start)}\n…[${s.length - room} characters left out]…\n${s.slice(s.length - (room - start))}`
}

/** TL-50, TL-51 */
export function printed(stdout: string, stderr: string): string {
  if (!stdout.trim() && !stderr.trim()) return '(no output)'
  if (!stdout.trim() || !stderr.trim()) return ends(stdout.trim() ? stdout : stderr, MAX_OUTPUT)
  const half = MAX_OUTPUT / 2
  const out = ends(stdout, Math.max(half, MAX_OUTPUT - stderr.length))
  const err = ends(stderr, Math.max(half, MAX_OUTPUT - stdout.length))
  return `${out}${out.endsWith('\n') ? '' : '\n'}[stderr]\n${err}`
}

interface Command {
  child: ChildProcess
  stdout: string
  stderr: string
  /** How much of each was already given (TL-53). */
  seen: [number, number]
  started: number
  /** Why navi stopped it, when it did. */
  stopped?: string
  /** How it ended; '' for well. */
  how?: string
  ended: Promise<void>
}

export interface Shell {
  run: (command: string, o?: { seconds?: number; background?: boolean; signal?: AbortSignal }) => Promise<string>
  output: (id: string, o?: { wait?: number; signal?: AbortSignal }) => Promise<string>
  stop: (id: string) => Promise<string>
  /** Stops everything still running (TL-55). */
  close: () => Promise<void>
  /** How long commands were waited for, in ms (HAR-20). */
  waited: () => number
}

const clamp = (n: number | undefined, or: number, most: number) => (Number.isFinite(n) ? Math.min(Math.max(n!, 0), most) : or)
const after = (seconds: number) => {
  let timer: NodeJS.Timeout
  return { over: new Promise<void>((r) => (timer = setTimeout(r, seconds * 1000))), clear: () => clearTimeout(timer) }
}

const signalled = (pid: number, signal: NodeJS.Signals | 0) => {
  try {
    return process.kill(pid, signal)
  } catch {
    return false
  }
}

const PS = ['-axo', 'pid=,ppid=']

/** The process and all it started: killed alone, a shell leaves its children running. */
function treeOf(pid: number, table: string): number[] {
  const of = new Map<number, number[]>()
  for (const line of table.split('\n')) {
    const [child, parent] = line.trim().split(/\s+/).map(Number)
    if (child) of.set(parent, [...(of.get(parent) ?? []), child])
  }
  const all = [pid]
  for (const p of all) all.push(...(of.get(p) ?? []))
  return all
}

/** Ends a command and all it started, by force after two seconds. */
async function endAll(pid: number) {
  const all = treeOf(pid, await new Promise<string>((r) => execFile('ps', PS, (_, out) => r(out ?? ''))))
  for (const p of all) signalled(p, 'SIGTERM')
  for (let i = 0; i < 40 && all.some((p) => signalled(p, 0)); i++) await new Promise((r) => setTimeout(r, 50))
  for (const p of all) signalled(p, 'SIGKILL')
}

/** Every command not yet over, whichever shell runs it. */
const going = new Set<Command>()
let watching = false
/** navi itself was told to end: there is no time to wait for them. */
function endGoing() {
  if (!going.size) return
  let table = ''
  try {
    table = execFileSync('ps', PS, { encoding: 'utf8' })
  } catch {
    // The commands themselves are still told.
  }
  for (const c of going) if (c.child.pid) for (const p of treeOf(c.child.pid, table)) signalled(p, 'SIGTERM')
}

export function makeShell(cwd: string | undefined, timeout = SHELL_TIMEOUT): Shell {
  const held = new Map<string, Command>()
  const running = new Set<Command>()
  let named = 0
  let waited = 0

  const start = (line: string): Command => {
    // Nobody is there to type: a command that asks gets an end of input, not a wait.
    const child = spawn(line, { cwd, shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const c: Command = { child, stdout: '', stderr: '', seen: [0, 0], started: Date.now(), ended: Promise.resolve() }
    for (const name of ['stdout', 'stderr'] as const)
      child[name]!.setEncoding('utf8').on('data', (d: string) => {
        if (c.stopped) return
        c[name] += d
        if (c.stdout.length + c.stderr.length > MOST_PRINTED) void stop(c, `it printed more than ${MOST_PRINTED / 1024 / 1024} MB`)
      })
    if (!watching) process.on('exit', endGoing)
    watching = true
    running.add(c)
    going.add(c)
    c.ended = new Promise((resolve) => {
      let late: NodeJS.Timeout | undefined
      const done = (how: string) => {
        clearTimeout(late)
        c.how ??= how
        running.delete(c)
        going.delete(c)
        // What it left running with `&` may print for as long as it likes: read, so it is not stopped by that, and not kept.
        for (const s of [child.stdout, child.stderr] as any[]) s?.removeAllListeners('data').resume().unref?.()
        resolve()
      }
      const said = (code: number | null, signal: string | null) => (code ? `exit ${code}` : (signal ?? ''))
      child.on('error', (e) => done(e.message))
      child.on('close', (code, signal) => done(said(code, signal)))
      // Something it left running may hold its output open for good.
      child.on('exit', (code, signal) => (late = setTimeout(() => done(said(code, signal)), 500)))
    })
    return c
  }

  const stop = async (c: Command, why = '') => {
    if (c.how !== undefined) return
    c.stopped ??= why
    if (c.child.pid) await endAll(c.child.pid)
    await c.ended
  }

  /** Waits for the command to end, at most so long; a stopped turn ends the command. */
  const wait = async (c: Command, seconds: number, signal?: AbortSignal) => {
    const from = Date.now()
    const limit = after(seconds)
    const stopped = new Promise<void>((r) => (signal?.aborted ? r() : signal?.addEventListener('abort', () => r(), { once: true })))
    await Promise.race([c.ended, limit.over, stopped])
    limit.clear()
    waited += Date.now() - from
    if (signal?.aborted) await stop(c)
  }

  const news = (c: Command) => {
    const out = printed(c.stdout.slice(c.seen[0]), c.stderr.slice(c.seen[1]))
    c.seen = [c.stdout.length, c.stderr.length]
    return out
  }
  const ending = (c: Command) => (c.stopped !== undefined ? `stopped${c.stopped && `: ${c.stopped}`}` : c.how ? `failed (${c.how})` : '')
  const age = (c: Command) => `${Math.round((Date.now() - c.started) / 100) / 10} s`
  const unknown = (id: string) => `There is no command ${id}${held.size ? `; running: ${[...held.keys()].join(', ')}` : ' running'}.`

  return {
    run: async (line, { seconds, background, signal } = {}) => {
      if (signal?.aborted) return 'command stopped before it ran.'
      if (background && running.size >= MOST_RUNNING) return `${MOST_RUNNING} commands are running already; stop one with stop_command first.`
      const c = start(line)
      await wait(c, background ? EARLY : clamp(seconds, timeout, LONGEST), signal)
      if (c.how !== undefined) {
        const how = ending(c)
        return `${how ? `command ${how}:\n` : ''}${news(c)}`
      }
      const id = String(++named)
      held.set(id, c)
      const still = background ? `running in the background as command ${id}` : `still running after ${age(c)}, so it goes on in the background as command ${id}`
      return `${still}; command_output waits for it, stop_command ends it. So far:\n${news(c)}`
    },
    output: async (id, { wait: seconds, signal } = {}) => {
      const c = held.get(id)
      if (!c) return unknown(id)
      await wait(c, clamp(seconds, SHELL_TIMEOUT, LONGEST), signal)
      if (c.how === undefined) return `command ${id} is still running after ${age(c)}. New output:\n${news(c)}`
      held.delete(id)
      return `command ${id} ${ending(c) || 'finished'}. New output:\n${news(c)}`
    },
    stop: async (id) => {
      const c = held.get(id)
      if (!c) return unknown(id)
      await stop(c)
      held.delete(id)
      return `command ${id} ${ending(c) || 'had finished'}. New output:\n${news(c)}`
    },
    close: async () => {
      await Promise.all([...running].map((c) => stop(c)))
      held.clear()
    },
    waited: () => waited,
  }
}
