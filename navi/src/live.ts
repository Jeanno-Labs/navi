import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { configDir } from 'neorouter'

/** What a running navi is doing (SES-19): at its prompt, answering, or asking you. */
export type LiveState = 'idle' | 'thinking' | 'waiting'

/** A running navi, as its file in `~/.navi/live/` says (SES-19). */
export interface Live {
  pid: number
  cwd: string
  /** The saved conversation it works in; none with `--new`. */
  file?: string
  /** Its `--session` name. */
  name?: string
  model?: string
  state: LiveState
  /** When it came to this state (ISO time). */
  since: string
  /** The last thing asked, cut short. */
  prompt?: string
  /** Its tmux pane and server socket, from `$TMUX_PANE` and `$TMUX`. */
  pane?: string
  socket?: string
}

export const liveDir = (home: string) => join(configDir(home), 'live')

const short = (s: string) => {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > 80 ? `${one.slice(0, 80)}…` : one
}

/**
 * SES-19: this navi's file, kept as it changes and removed when it exits.
 * Written aside and renamed, so a reader never sees half of one; a file that
 * cannot be written is only the listing's loss.
 */
export function makeLive(home: string, base: Omit<Live, 'state' | 'since' | 'pid'>, env: NodeJS.ProcessEnv = process.env, pid = process.pid) {
  const dir = liveDir(home)
  const file = join(dir, `${pid}.json`)
  const pane = env.TMUX_PANE?.trim()
  const socket = env.TMUX?.split(',')[0]?.trim()
  let now: Live = { pid, ...base, state: 'idle', since: new Date().toISOString(), ...(pane && { pane }), ...(pane && socket && { socket }) }
  let closed = false
  const write = () => {
    if (closed) return
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const tmp = `${file}.tmp`
      writeFileSync(tmp, JSON.stringify(now), { mode: 0o600 })
      renameSync(tmp, file)
    } catch {}
  }
  const close = () => {
    closed = true
    rmSync(file, { force: true })
  }
  process.once('exit', close)
  write()
  return {
    set(state: LiveState, prompt?: string) {
      if (state === now.state && prompt === undefined) return
      now = { ...now, ...(state !== now.state && { state, since: new Date().toISOString() }), ...(prompt !== undefined && { prompt: short(prompt) }) }
      write()
    },
    close,
  }
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    // EPERM: it runs, as someone else.
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

const ORDER: Record<LiveState, number> = { waiting: 0, thinking: 1, idle: 2 }

/**
 * SES-20, SES-21: every running navi, those waiting on you first, then those
 * answering, then those at their prompt; longest in that state first. A file
 * whose process is gone is deleted.
 */
export function listLive(home: string, isAlive = alive): Live[] {
  const dir = liveDir(home)
  const found: Live[] = []
  for (const name of (() => { try { return readdirSync(dir) } catch { return [] } })()) {
    const m = /^(\d+)\.json$/.exec(name)
    if (!m) continue
    const path = join(dir, name)
    let live: Live | undefined
    try {
      live = JSON.parse(readFileSync(path, 'utf8'))
    } catch {}
    if (!live || live.pid !== Number(m[1]) || !isAlive(live.pid)) {
      // Gone, or a file no navi wrote whole: nothing to list.
      if (!live || !isAlive(Number(m[1]))) rmSync(path, { force: true })
      continue
    }
    found.push(live)
  }
  return found.sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.since.localeCompare(b.since))
}

/** How long, briefly: "12 s", "5 min", "3 h", "2 days". */
export function lasted(since: string, now = new Date()): string {
  const s = Math.max(0, Math.round((now.getTime() - new Date(since).getTime()) / 1000))
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.round(s / 60)} min`
  if (s < 48 * 3600) return `${Math.round(s / 3600)} h`
  return `${Math.round(s / 86400)} days`
}
