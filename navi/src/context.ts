import { readFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

/** A directory's context is the first of these it has (CTX-6). */
export const CONTEXT_FILES = ['NAVI.md', 'AGENTS.md', 'CLAUDE.md']
export const MAX_CONTEXT = 8000

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  )
}

async function contextIn(dir: string): Promise<{ file: string; text: string } | undefined> {
  for (const name of CONTEXT_FILES) {
    const file = join(dir, name)
    const text = await readFile(file, 'utf8').catch(() => '')
    if (text.trim()) return { file, text: text.trim() }
  }
}

/**
 * Walks up from the working directory to the repo root, collecting each
 * directory's context file and returning them root-first — so running navi inside one package of
 * a monorepo gets the repo's context as well as the package's. It stops at the
 * repo root because a NAVI.md above that belongs to a different project.
 *
 * This is the cure for answers invented from directory names: the model
 * confabulates when nothing in the tree says what the code is for.
 */
export async function collectContext(cwd: string, stopAt = homedir()): Promise<string> {
  const sections: string[] = []
  let room = MAX_CONTEXT

  for (let dir = cwd; ; dir = dirname(dir)) {
    const found = await contextIn(dir)
    if (found) {
      // CTX-7: nearest first, so what is cut is what is furthest from the work.
      const { file, text } = found
      sections.unshift(`# ${file}\n${text.length > room ? `${text.slice(0, room)}\n…[context truncated: the rest is in ${file}]` : text}`)
      room = Math.max(0, room - text.length)
    }
    // Home is a boundary too: outside a repo, climbing to / would otherwise
    // pull in a stray NAVI.md that has nothing to do with the task at hand.
    if ((await exists(join(dir, '.git'))) || dir === stopAt || dirname(dir) === dir) break
  }

  return sections.join('\n\n')
}
