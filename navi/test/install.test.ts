import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const INSTALL = join(import.meta.dirname, '..', 'install.sh')
const HERE = `navi-${process.platform === 'darwin' ? 'darwin' : 'linux'}-${process.arch === 'arm64' ? 'arm64' : 'x64'}`
/** What the stand-in binary is: enough for install.sh to see it start. */
const BINARY = '#!/bin/sh\necho "usage: navi (stand-in)"\n'
const exists = (p: string) => stat(p).then(() => true, () => false)

/** GitHub's releases list, not in version order: the Raycast jack-in's, navi's with `assets`, and the files. */
async function releases({ assets = [HERE], sha = '' } = {}) {
  const server = createServer((req, res) => {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    if (req.url === '/releases')
      return res.end(
        JSON.stringify([
          { tag_name: 'raycast-v2.0.0', assets: [{ browser_download_url: `${base}/download/raycast-v2.0.0/navi-raycast.tar.gz` }] },
          ...['navi-v10.0.0-rc1', 'navi-v9.9.8', 'navi-v9.9.9', 'navi-vtest'].map((tag) => ({
            tag_name: tag,
            assets: assets.map((a) => ({ browser_download_url: `${base}/download/${tag}/${a}` })),
          })),
        ], null, 2),
      )
    if (req.url === `/download/navi-v9.9.9/${HERE}`) return res.end(BINARY)
    if (req.url === `/download/navi-v9.9.9/${HERE}.sha256`) return res.end(`${sha || createHash('sha256').update(BINARY).digest('hex')}  ${HERE}\n`)
    res.writeHead(404).end()
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/releases`, close: () => (server.closeAllConnections(), server.close()) }
}

/** install.sh as piped from curl: a copy with no checkout beside it, in a home of its own. */
async function install(args: string[], env: Record<string, string>, home?: string) {
  home ??= await mkdtemp(join(tmpdir(), 'navi-install-'))
  const script = join(await mkdtemp(join(tmpdir(), 'navi-piped-')), 'install.sh')
  await copyFile(INSTALL, script)
  const child = spawn('sh', [script, ...args], { env: { PATH: process.env.PATH, HOME: home, ...env } })
  let out = ''
  child.stdout.on('data', (c) => (out += c))
  child.stderr.on('data', (c) => (out += c))
  const code = await new Promise<number>((r) => child.on('close', (c) => r(c ?? -1)))
  return { code, out, home }
}

// BIN-5
test('piped from curl, install.sh puts the newest released binary for this computer behind the launcher, replacing a source install', async () => {
  const r = await releases()
  const home = await mkdtemp(join(tmpdir(), 'navi-install-'))
  // A source install from before, cloned by install.sh.
  await mkdir(join(home, '.local/share/navi/.git'), { recursive: true })
  await writeFile(join(home, '.local/share/navi/.git/navi-install'), '')
  const got = await install([], { NAVI_RELEASES: r.url }, home)
  r.close()
  assert.equal(got.code, 0, got.out)
  assert.match(got.out, new RegExp(`Downloading ${HERE} from .*/download/navi-v9\\.9\\.9…`))
  assert.match(got.out, /Removed the source install in .*\.local\/share\/navi\n/)
  assert.equal(await readFile(join(home, '.local/share/navi-bin/navi'), 'utf8'), BINARY)
  const launcher = await readFile(join(home, '.local/bin/navi'), 'utf8')
  assert.match(launcher, /# installed by navi's install\.sh\nexec ".*\.local\/share\/navi-bin\/navi" "\$@"\n$/)
  assert.equal(await exists(join(home, '.local/share/navi')), false)
  assert.match(got.out, /Installed navi → /)
  // --uninstall takes it all back.
  const gone = await install(['--uninstall'], {}, home)
  assert.equal(gone.code, 0, gone.out)
  assert.match(gone.out, /Removed .*\.local\/bin\/navi\nRemoved .*\.local\/share\/navi-bin\n/)
  assert.equal(await exists(join(home, '.local/share/navi-bin')), false)
})

// BIN-5: a download that is not what was released is not installed.
test('a binary whose SHA-256 is not the released one is not installed', async () => {
  const r = await releases({ sha: 'f'.repeat(64) })
  const got = await install([], { NAVI_RELEASES: r.url })
  r.close()
  assert.equal(got.code, 1)
  assert.match(got.out, /the download's SHA-256 is [0-9a-f]{64}, not f{64}; nothing was installed/)
  assert.equal(await exists(join(got.home, '.local/bin/navi')), false)
  assert.equal(await exists(join(got.home, '.local/share/navi-bin/navi')), false)
  assert.equal(await exists(join(got.home, '.local/share/navi-bin/navi.new')), false)
})

// BIN-5: no binary for this computer, or NAVI_FROM_SOURCE=1: from source, as before.
test('with no binary for this computer, or asked to, install.sh installs from source', async () => {
  const r = await releases({ assets: ['navi-plan9-mips'] })
  try {
    for (const env of [{ NAVI_RELEASES: r.url }, { NAVI_RELEASES: r.url, NAVI_FROM_SOURCE: '1' }] as Record<string, string>[]) {
      const got = await install([], { ...env, NAVI_REPO: '/nowhere/navi.git' })
      assert.equal(got.code, 1, got.out)
      assert.doesNotMatch(got.out, /Downloading navi-/)
      assert.match(got.out, /Downloading navi to [^]*could not clone \/nowhere\/navi\.git/)
    }
  } finally {
    r.close()
  }
})

// BIN-9
test('run again, install.sh downloads nothing when navi is the newest, and an update says from which version', async () => {
  const r = await releases()
  try {
    const first = await install([], { NAVI_RELEASES: r.url })
    assert.equal(first.code, 0, first.out)
    const marker = join(first.home, '.local/share/navi-bin/.navi-install')
    assert.equal(await readFile(marker, 'utf8'), '9.9.9\n')
    const again = await install([], { NAVI_RELEASES: r.url }, first.home)
    assert.equal(again.code, 0, again.out)
    assert.equal(again.out, 'navi 9.9.9 is the newest.\n')
    for (const [had, said] of [['9.9.8\n', 'navi 9.9.8 → 9.9.9'], ['', 'navi to 9.9.9']]) {
      await writeFile(marker, had)
      const update = await install([], { NAVI_RELEASES: r.url }, first.home)
      assert.equal(update.code, 0, update.out)
      assert.match(update.out, new RegExp(`Downloading ${HERE} .*\\nUpdated ${said.replaceAll('.', '\\.')}\\.\\n$`))
      assert.equal(await readFile(marker, 'utf8'), '9.9.9\n')
    }
  } finally {
    r.close()
  }
})

// BIN-7
test('a release from main is the newest tag one higher, or the base when that is higher', async () => {
  const next = (base: string, ...tags: string[]) =>
    new Promise<string>((done) => {
      const child = spawn('sh', [join(import.meta.dirname, '..', 'scripts', 'next-version.sh'), base])
      let out = ''
      child.stdout.on('data', (c) => (out += c))
      child.on('close', () => done(out.trim()))
      child.stdin.end(tags.map((t) => `${t}\n`).join(''))
    })
  assert.equal(await next('0.1.0'), '0.1.0')
  assert.equal(await next('0.1.0', 'navi-v0.1.0'), '0.1.1')
  assert.equal(await next('0.1.0', 'navi-v0.1.9', 'navi-v0.1.10', 'navi-v0.1.2'), '0.1.11')
  assert.equal(await next('0.2.0', 'navi-v0.1.10'), '0.2.0')
})

// BIN-9: GitHub not answering never swaps a single-file navi for a source one.
test('when the releases cannot be read, a single-file navi is left as it is', async () => {
  const r = await releases()
  const first = await install([], { NAVI_RELEASES: r.url })
  r.close()
  assert.equal(first.code, 0, first.out)
  const got = await install([], { NAVI_RELEASES: 'http://127.0.0.1:9/releases', NAVI_REPO: '/nowhere/navi.git' }, first.home)
  assert.equal(got.code, 1)
  assert.match(got.out, /could not find navi's newest release .*; navi was left as it is/)
  assert.doesNotMatch(got.out, /Downloading navi to/)
  assert.equal(await readFile(join(first.home, '.local/share/navi-bin/navi'), 'utf8'), BINARY)
})
