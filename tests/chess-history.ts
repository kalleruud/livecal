import { beforeEach, afterEach } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export function isolateChessHistory() {
  let directory: string
  const previous = process.env.CACHE_DIR
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'chess-history-'))
    process.env.CACHE_DIR = directory
  })
  afterEach(() => {
    if (previous === undefined) delete process.env.CACHE_DIR
    else process.env.CACHE_DIR = previous
    rmSync(directory, { recursive: true })
  })
}
