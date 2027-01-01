import { Database } from 'bun:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ChessPairings, ChessPlayer, ChessTournament } from './types.ts'

const RETENTION_MS = 90 * 24 * 60 * 60 * 1000

type Snapshot = Omit<ChessTournament, 'pairings'> & {
  pairings: [string, ChessPairings][]
}

function openDatabase(): Database {
  const directory = process.env.CACHE_DIR || './cache'
  mkdirSync(directory, { recursive: true })
  const db = new Database(join(directory, 'chess.sqlite'), { create: true })
  db.run(
    'CREATE TABLE IF NOT EXISTS tours (id TEXT PRIMARY KEY, lastStart INTEGER, data TEXT)'
  )
  return db
}

export function getSavedIds(): string[] {
  using db = openDatabase()
  return db
    .query<{ id: string }, []>('SELECT id FROM tours')
    .all()
    .map(({ id }) => id)
}

/** Keep the last schedule and games even if the next sync misses the finish. */
export function withHistory(
  current: ChessTournament[],
  activeIds: string[],
  skipped: Map<string, ChessPlayer[]>,
  now = Date.now()
): ChessTournament[] {
  using db = openDatabase()
  const save = db.query(`INSERT INTO tours VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET lastStart = excluded.lastStart, data = excluded.data
    WHERE data != excluded.data`)
  db.transaction(() => {
    for (const tournament of current) {
      const lastStart = Math.max(
        0,
        ...tournament.rounds.map(r => r.startsAt ?? 0)
      )
      const snapshot: Snapshot = {
        ...tournament,
        pairings: [...tournament.pairings],
      }
      // An undated board section can borrow its start from another section.
      save.run(tournament.tour.id, lastStart || now, JSON.stringify(snapshot))
    }
    // A newly published roster can rule out a provisional event. Keep any
    // games fetched by other subscriptions when updating just the roster.
    const update = db.query(
      "UPDATE tours SET data = json_set(data, '$.players', json(?)) WHERE id = ? AND json_extract(data, '$.players') != ?"
    )
    for (const [id, players] of skipped) {
      const roster = JSON.stringify(players)
      update.run(roster, id, roster)
    }
    db.run('DELETE FROM tours WHERE lastStart < ?', [now - RETENTION_MS])
  })()

  const tournaments = [...current]
  // The live list wins even when this subscription filtered the tournament out.
  const archived = db.query<{ data: string }, [string]>(
    'SELECT data FROM tours WHERE id NOT IN (SELECT value FROM json_each(?))'
  )
  for (const { data } of archived.iterate(JSON.stringify(activeIds))) {
    const snapshot: Snapshot = JSON.parse(data)
    const rounds = snapshot.rounds.filter(r => !r.startsAt || r.startsAt <= now)
    if (rounds.length) {
      tournaments.push({
        ...snapshot,
        rounds,
        pairings: new Map(snapshot.pairings),
      })
    }
  }
  return tournaments
}
