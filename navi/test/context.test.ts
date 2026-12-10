import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { collectContext } from '../src/context.ts'

async function monorepo() {
  const root = await mkdtemp(join(tmpdir(), 'navi-c-'))
  await mkdir(join(root, '.git'))
  await mkdir(join(root, 'pkg'))
  await writeFile(join(root, 'NAVI.md'), 'ROOT: a monorepo of two packages.')
  await writeFile(join(root, 'pkg', 'NAVI.md'), 'PKG: the cli.')
  return root
}

test('reads the context file sitting in the working directory', async () => {
  const root = await monorepo()

  assert.match(await collectContext(root), /ROOT: a monorepo/)
})

// CTX-1
test('collects the package file and the repo root file, root first', async () => {
  const root = await monorepo()

  const out = await collectContext(join(root, 'pkg'))

  assert.match(out, /ROOT: a monorepo/)
  assert.match(out, /PKG: the cli/)
  assert.ok(out.indexOf('ROOT:') < out.indexOf('PKG:'))
})

// CTX-3
test('each file is headed by its absolute path, with a blank line between them', async () => {
  const root = await monorepo()
  assert.equal(
    await collectContext(join(root, 'pkg')),
    `# ${join(root, 'NAVI.md')}\nROOT: a monorepo of two packages.\n\n# ${join(root, 'pkg', 'NAVI.md')}\nPKG: the cli.`,
  )
})

// CTX-2
test('stops climbing at the repo root', async () => {
  // A NAVI.md above the repo belongs to a different project.
  const outer = await mkdtemp(join(tmpdir(), 'navi-c-'))
  await writeFile(join(outer, 'NAVI.md'), 'OUTSIDE: not ours.')
  const repo = join(outer, 'repo')
  await mkdir(join(repo, '.git'), { recursive: true })
  await writeFile(join(repo, 'NAVI.md'), 'ROOT: ours.')

  const out = await collectContext(repo)

  assert.match(out, /ROOT: ours/)
  assert.doesNotMatch(out, /OUTSIDE/)
})

// CTX-5
test('a project with no context file is silent, not an error', async () => {
  const bare = await mkdtemp(join(tmpdir(), 'navi-c-'))

  assert.equal(await collectContext(bare), '')
})

// CTX-7
test('caps the total so a huge file cannot crowd out the conversation, and says where the rest is', async () => {
  const root = await mkdtemp(join(tmpdir(), 'navi-c-'))
  await mkdir(join(root, '.git'))
  await writeFile(join(root, 'NAVI.md'), 'x'.repeat(20_000))

  const out = await collectContext(root)

  assert.ok(out.length <= 8300, `expected a cap, got ${out.length}`)
  assert.ok(out.endsWith(`…[context truncated: the rest is in ${join(root, 'NAVI.md')}]`))
})

// CTX-7
test('when the files do not all fit, the one furthest from the work is cut', async () => {
  const root = await monorepo()
  await writeFile(join(root, 'NAVI.md'), `ROOT ${'r'.repeat(7000)} ROOT-END`)
  await writeFile(join(root, 'pkg', 'NAVI.md'), `PKG ${'p'.repeat(5000)} PKG-END`)

  const out = await collectContext(join(root, 'pkg'))

  assert.match(out, /PKG-END$/)
  assert.match(out, /ROOT r+/)
  assert.doesNotMatch(out, /ROOT-END/)
  assert.ok(out.indexOf('ROOT') < out.indexOf('PKG'))
})

// CTX-6
test('a directory without NAVI.md gives its AGENTS.md, else its CLAUDE.md, and only one', async () => {
  const root = await mkdtemp(join(tmpdir(), 'navi-c-'))
  await mkdir(join(root, '.git'))
  await writeFile(join(root, 'CLAUDE.md'), 'FROM-CLAUDE')
  assert.match(await collectContext(root), /CLAUDE\.md\nFROM-CLAUDE$/)

  await writeFile(join(root, 'AGENTS.md'), 'FROM-AGENTS')
  assert.match(await collectContext(root), /AGENTS\.md\nFROM-AGENTS$/)

  await writeFile(join(root, 'NAVI.md'), 'FROM-NAVI')
  const out = await collectContext(root)
  assert.match(out, /NAVI\.md\nFROM-NAVI$/)
  assert.doesNotMatch(out, /FROM-AGENTS|FROM-CLAUDE/)

  await writeFile(join(root, 'NAVI.md'), '')
  assert.equal(await collectContext(root), '')
})

// CTX-6
test('a NAVI.md that cannot be read is an error, not a reason to use another file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'navi-c-'))
  await mkdir(join(root, '.git'))
  await mkdir(join(root, 'NAVI.md'))
  await writeFile(join(root, 'CLAUDE.md'), 'FROM-CLAUDE')
  await assert.rejects(collectContext(root), /EISDIR/)
})
