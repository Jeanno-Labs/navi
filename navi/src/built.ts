/**
 * What the single-file navi (BIN-1) has built in, set by its entry point
 * before anything else runs; empty when navi runs from its source.
 */
export const built: {
  /** The manual, as a path the binary can read (PRM-15). */
  manual?: string
  /** True in the binary: Playwright's installer is navi itself, given PLAYWRIGHT (BIN-3). */
  single?: boolean
  /** Playwright's `browsers.json`, which the browsers navi uses are kept by (BIN-6). */
  browsers?: unknown
  /** The release's version (BIN-8); none in a build of no release. */
  version?: string
} = {}

/** The first argument that makes the single-file navi run Playwright's own command line (BIN-3). */
export const PLAYWRIGHT = '__playwright'
