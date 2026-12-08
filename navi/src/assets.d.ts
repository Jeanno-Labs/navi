// Files the single-file navi builds in (BIN-1): a path it can read.
declare module '*.md' {
  const path: string
  export default path
}

// Playwright's own command line (BIN-3), which it does not type.
declare module 'playwright-core/lib/bootstrap'
declare module 'playwright-core/lib/coreBundle'
declare module 'playwright-core/lib/utilsBundle'
