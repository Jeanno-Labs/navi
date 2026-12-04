/**
 * The arrow-key picker `navi setup` asks with on a terminal (SET-40 to
 * SET-47): a list with the current row highlighted, and an inline Yes/No.
 * Keys come through `Keys`, so tests drive it with key names; on a terminal
 * `terminalKeys` reads them raw from stdin.
 */

/** A key by name ('up', 'enter', 'escape', 'ctrl-c', …) or the character typed. */
export type Key = string

export interface Keys {
  /** Starts reading keys: raw mode, cursor hidden. */
  open(): void
  /** Puts the terminal back as it was. */
  close(): void
  /** The next key; null at EOF. 'resize' when the terminal changed size. */
  next(): Promise<Key | null>
  write(s: string): void
  size(): { rows: number; columns: number }
}

export interface Option {
  label: string
  detail?: string
  current?: boolean
  /** A heading drawn above the row; never selectable. */
  heading?: string
}

export interface ListSpec {
  title: string
  rows: Option[]
  /** Letter shortcuts, each drawn below the list with what it does. */
  keys?: Record<string, string>
  /** Typing narrows the list (long model lists). */
  filter?: boolean
  /** What Esc does, as words: "go back", "finish". */
  leave: string
}

const SGR = (code: string, s: string) => (code ? `\x1b[${code}m${s}\x1b[0m` : s)
const SELECTED = '1;7'
const BOLD = '1'
const DIM = '2'
const HIDE_CURSOR = '\x1b[?25l'
const SHOW_CURSOR = '\x1b[?25h'

/** SET-46: whether setup can ask with the picker; otherwise numbered lines as before. */
export function canPick(env: Record<string, string | undefined>, stdinTTY: boolean | undefined, stdoutTTY: boolean | undefined): boolean {
  return !!stdinTTY && !!stdoutTTY && env.TERM !== 'dumb' && env.NAVI_SETUP_PLAIN !== '1'
}

/** Raw terminal input as key names; a lone ESC in a read is Escape. */
export function decodeKeys(s: string): Key[] {
  const keys: Key[] = []
  const chars = [...s]
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]
    if (c === '\x1b') {
      const next = chars[i + 1]
      if (next === '[' || next === 'O') {
        let j = i + 2
        let params = ''
        while (j < chars.length && /[\x20-\x3f]/.test(chars[j])) params += chars[j++]
        const final = chars[j]
        i = j
        const named: Record<string, Key> = { A: 'up', B: 'down', C: 'right', D: 'left', H: 'home', F: 'end', Z: 'shift-tab' }
        const tilde: Record<string, Key> = { '1': 'home', '7': 'home', '4': 'end', '8': 'end', '3': 'delete', '5': 'pageup', '6': 'pagedown' }
        const key = final === '~' ? tilde[params] : final ? named[final] : undefined
        if (key) keys.push(key)
        continue
      }
      if (next === undefined || next === '\x1b') keys.push('escape')
      // Alt and a key: nothing here uses it.
      else i++
      continue
    }
    if (c === '\r') {
      if (chars[i + 1] === '\n') i++
      keys.push('enter')
    } else if (c === '\n') keys.push('enter')
    else if (c === '\x7f' || c === '\b') keys.push('backspace')
    else if (c === '\t') keys.push('tab')
    else if (c === '\x03') keys.push('ctrl-c')
    else if (c === '\x04') keys.push('ctrl-d')
    else if (c === '\x10') keys.push('ctrl-p')
    else if (c === '\x0e') keys.push('ctrl-n')
    else if (c === '\x15') keys.push('ctrl-u')
    else if (c >= ' ') keys.push(c)
  }
  return keys
}

/** Styled pieces cut to `width` columns, so no line wraps and redrawing stays exact. */
function paint(segs: [string, string?][], width: number): string {
  let left = width
  let out = ''
  for (const [text, code = ''] of segs) {
    if (left <= 0) break
    if (!text) continue
    const chars = [...text]
    const fits = chars.length <= left
    const s = fits ? text : `${chars.slice(0, left - 1).join('')}…`
    left = fits ? left - chars.length : 0
    out += SGR(code, s)
  }
  return out
}

/** What the picker drew last, redrawn in place. */
class Frame {
  private drawn = 0
  constructor(private k: Keys) {}
  private erase() {
    if (!this.drawn) return ''
    return `\r${this.drawn > 1 ? `\x1b[${this.drawn - 1}A` : ''}\x1b[J`
  }
  draw(lines: string[]) {
    this.k.write(this.erase() + lines.join('\n'))
    this.drawn = lines.length
  }
  /** Replaces the frame with these lines, for good. */
  end(lines: string[]) {
    this.k.write(this.erase() + lines.map((l) => `${l}\n`).join(''))
    this.drawn = 0
  }
}

async function session<T>(k: Keys, body: () => Promise<T>): Promise<T> {
  k.open()
  try {
    return await body()
  } finally {
    k.close()
  }
}

/**
 * SET-40 to SET-44: the index picked, a letter of `keys`, 'back' (Esc) or
 * 'eof' (^C, ^D, end of input).
 */
export function pickList(k: Keys, { title, rows, keys = {}, filter = false, leave }: ListSpec): Promise<number | string> {
  const all = rows.map((_, i) => i)
  let q = ''
  let num = ''
  let sel = Math.max(0, rows.findIndex((r) => r.current))
  let top = 0
  let room = 1
  const frame = new Frame(k)
  const shown = () => (q ? all.filter((i) => rows[i].label.toLowerCase().includes(q.toLowerCase())) : all)

  const render = (): string[] => {
    const { rows: height, columns } = k.size()
    const width = Math.max(10, columns - 1)
    const vis = shown()
    const full = vis.length === rows.length
    const wide = Math.max(0, ...vis.filter((i) => rows[i].detail).map((i) => rows[i].label.length))
    const w = Math.max(2, String(vis.length).length)
    const list: { text: string; at?: number }[] = []
    vis.forEach((i, n) => {
      const r = rows[i]
      if (r.heading && full) list.push({ text: paint([[`  ${r.heading}`, BOLD]], width) })
      const head = `${String(n + 1).padStart(w)}  ${r.label}`
      const detail = r.detail ? `  ${' '.repeat(Math.max(0, wide - r.label.length))}${r.detail}` : ''
      const mark = r.current ? '  (current)' : ''
      const text =
        i === sel
          ? paint([['❯ ', BOLD], [head + detail + mark, SELECTED]], width)
          : paint([[`  ${head}`], [detail, DIM], [mark, DIM]], width)
      list.push({ text, at: i })
    })
    if (!vis.length) list.push({ text: paint([['   nothing matches', DIM]], width) })

    const tail: string[] = []
    const letters = Object.entries(keys)
    if (letters.length) tail.push('', ...letters.map(([key, what]) => paint([[`    ${key}  ${what}`]], width)))
    if (filter) tail.push(paint([['Filter: '], q ? [q] : ['type to search', DIM]], width))
    tail.push(paint([[`↑↓ to move, Enter to choose, Esc to ${q ? 'clear the filter' : leave}`, DIM]], width))
    const head = ['', paint([[title]], width)]

    // SET-43: a list taller than the terminal scrolls, the selected row kept in view.
    const fits = Math.max(3, height - 1 - head.length - tail.length)
    let body = list.map((l) => l.text)
    if (list.length > fits) {
      room = fits - 2
      const at = list.findIndex((l) => l.at === sel)
      // Its heading comes into view with the first row under it.
      const want = at > 0 && list[at - 1].at === undefined ? at - 1 : at
      if (want < top) top = want
      if (at >= top + room) top = at - room + 1
      top = Math.max(0, Math.min(top, list.length - room))
      const count = (ls: typeof list) => ls.filter((l) => l.at !== undefined).length
      const above = count(list.slice(0, top))
      const below = count(list.slice(top + room))
      body = [
        above ? paint([[`   ↑ ${above} more`, DIM]], width) : '',
        ...body.slice(top, top + room),
        below ? paint([[`   ↓ ${below} more`, DIM]], width) : '',
      ]
    } else room = list.length
    return [...head, ...body, ...tail]
  }

  const move = (by: number, wrap = true) => {
    const vis = shown()
    if (!vis.length) return
    const p = Math.max(0, vis.indexOf(sel))
    const to = wrap ? (p + by + vis.length) % vis.length : Math.max(0, Math.min(vis.length - 1, p + by))
    sel = vis[to]
  }
  // SET-44: after a pick, the title and what was picked, dim.
  const picked = (i: number) => {
    frame.end(['', paint([[`${title} ${rows[i].label}`, DIM]], Math.max(10, k.size().columns - 1))])
    return i
  }
  const gone = <T>(v: T) => {
    frame.end([])
    return v
  }

  return session(k, async () => {
    for (;;) {
      const vis = shown()
      if (vis.length && !vis.includes(sel)) sel = vis[0]
      frame.draw(render())
      const key = await k.next()
      if (key === null || key === 'ctrl-c' || key === 'ctrl-d') return gone('eof')
      if (key === 'resize') continue
      // SET-41: digits pick by number, at once when no longer number could match.
      if (/^[0-9]$/.test(key) && !q) {
        const ok = (s: string) => s !== '' && Number(s) >= 1 && Number(s) <= vis.length
        num = ok(num + key) ? num + key : ok(key) ? key : ''
        if (num) {
          sel = vis[Number(num) - 1]
          if (Number(num) * 10 > vis.length) return picked(sel)
        }
        continue
      }
      num = ''
      const low = key.toLowerCase()
      if (key.length === 1 && !q && Object.hasOwn(keys, low)) return gone(low)
      if (key === 'enter') {
        if (vis.length) return picked(sel)
      } else if (key === 'escape') {
        if (!q) return gone('back')
        q = ''
      } else if (key === 'up' || key === 'ctrl-p' || key === 'shift-tab' || (key === 'k' && !filter)) move(-1)
      else if (key === 'down' || key === 'ctrl-n' || key === 'tab' || (key === 'j' && !filter)) move(1)
      else if (key === 'pageup') move(-room, false)
      else if (key === 'pagedown') move(room, false)
      else if (key === 'home') move(-vis.length, false)
      else if (key === 'end') move(vis.length, false)
      else if (filter && key === 'backspace') q = q.slice(0, -1)
      else if (filter && key === 'ctrl-u') q = ''
      else if (filter && [...key].length === 1) q += key
    }
  })
}

/** SET-45: Yes and No on the question's line; true, false or 'eof'. */
export function pickYesNo(k: Keys, question: string, initial = false): Promise<boolean | 'eof'> {
  const lead = question.match(/^\n*/)![0].length
  const q = question.slice(lead)
  const blank: string[] = Array(lead).fill('')
  let yes = initial
  const frame = new Frame(k)
  const width = () => Math.max(10, k.size().columns - 1)
  const done = (v: boolean) => {
    frame.end([...blank, paint([[`${q} ${v ? 'Yes' : 'No'}`, DIM]], width())])
    return v
  }
  return session(k, async () => {
    for (;;) {
      frame.draw([...blank, paint([[`${q}  `], ['Yes', yes ? SELECTED : ''], ['  '], ['No', yes ? '' : SELECTED]], width())])
      const key = await k.next()
      if (key === null || key === 'ctrl-c' || key === 'ctrl-d') {
        frame.end([...blank, paint([[q, DIM]], width())])
        return 'eof'
      }
      const low = key.toLowerCase()
      if (low === 'y') return done(true)
      if (low === 'n' || key === 'escape') return done(false)
      if (key === 'enter') return done(yes)
      if (['left', 'right', 'up', 'down', 'tab', 'shift-tab', 'ctrl-p', 'ctrl-n', 'h', 'l', 'j', 'k'].includes(key)) yes = !yes
    }
  })
}

const SIGNALS: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP']

/** SET-46: stdin raw and the cursor hidden while picking, put back however picking ends. */
export function terminalKeys(input: NodeJS.ReadStream, output: NodeJS.WriteStream): Keys {
  const queue: (Key | null)[] = []
  let wake: ((k: Key | null) => void) | null = null
  let active = false
  const push = (key: Key | null) => {
    if (!wake) return void queue.push(key)
    const w = wake
    wake = null
    w(key)
  }
  const onData = (c: Buffer | string) => {
    for (const key of decodeKeys(String(c))) push(key)
  }
  const onEnd = () => push(null)
  const onResize = () => push('resize')
  // Put back, then die of the signal as if we had not caught it.
  const onSignal = (sig: NodeJS.Signals) => {
    close()
    process.kill(process.pid, sig)
  }
  function close() {
    if (!active) return
    active = false
    input.off('data', onData)
    input.off('end', onEnd)
    output.off('resize', onResize)
    for (const s of SIGNALS) process.off(s, onSignal)
    process.off('exit', close)
    input.setRawMode?.(false)
    input.pause()
    output.write(SHOW_CURSOR)
  }
  return {
    open() {
      // Already open: keys pressed before this question are dropped, as a line
      // question drops typed-ahead text (CLI-8); ^C and ^D are kept.
      if (active) {
        const keep = queue.filter((k) => k === null || k === 'ctrl-c' || k === 'ctrl-d')
        queue.splice(0, Infinity, ...keep)
        return
      }
      active = true
      queue.length = 0
      for (const s of SIGNALS) process.once(s, onSignal)
      process.on('exit', close)
      input.setRawMode?.(true)
      input.on('data', onData)
      input.on('end', onEnd)
      output.on('resize', onResize)
      input.resume()
      output.write(HIDE_CURSOR)
      if (input.readableEnded) push(null)
    },
    close,
    next: () => (queue.length ? Promise.resolve(queue.shift()!) : new Promise((resolve) => (wake = resolve))),
    write: (s) => void output.write(s),
    size: () => ({ rows: output.rows || 24, columns: output.columns || 80 }),
  }
}
