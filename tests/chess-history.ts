import { beforeEach, afterEach, setSystemTime } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Late enough that the championships of 2026 are no longer recovered */
const NOW = new Date('2027-06-01T12:00:00Z')

export function isolateChessHistory() {
  let directory: string
  const previous = process.env.CACHE_DIR
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'chess-history-'))
    process.env.CACHE_DIR = directory
    setSystemTime(NOW)
  })
  afterEach(() => {
    setSystemTime()
    if (previous === undefined) delete process.env.CACHE_DIR
    else process.env.CACHE_DIR = previous
    rmSync(directory, { recursive: true })
  })
}
