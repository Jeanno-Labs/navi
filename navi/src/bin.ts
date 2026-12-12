// BIN-1: the entry point of the single-file navi (`npm run build:bin`). What a
// checkout finds beside its source is built in here; then it is navi as usual.
import manual from '../MANUAL.md' with { type: 'file' }
import browsers from '../../node_modules/playwright-core/browsers.json' with { type: 'json' }
import { built, PLAYWRIGHT } from './built.ts'

built.manual = manual
built.single = true
built.browsers = browsers
declare const NAVI_BUILD_VERSION: string
built.version = NAVI_BUILD_VERSION || undefined
if (process.argv[2] === PLAYWRIGHT) {
  // BIN-3: Playwright's own command line, as its cli.js runs it.
  // Named literally, so they are built in.
  await import('playwright-core/lib/bootstrap')
  const { libCli } = await import('playwright-core/lib/coreBundle')
  const { program } = await import('playwright-core/lib/utilsBundle')
  libCli.decorateProgram(program)
  program.parse([process.argv[0], PLAYWRIGHT, ...process.argv.slice(3)])
} else await import('./cli.ts')
