import { fetchTournament } from './api.ts'
import { getSavedIds } from './history.ts'
import type { ChessTourWithRounds } from './types.ts'

/**
 * The World Rapid & Blitz Championships 2026 ended before Livecal started to
 * save finished tournaments, so they are fetched by Lichess tournament ID.
 */
const MISSED = [
  'wUgQa6Qd', // Rapid, Open, boards 1-30
  'TJVFnFcL', // Rapid, Open, boards 31+
  'ZgU5O7qM', // Rapid, Women
  '6IfWO9Z4', // Blitz, Open, boards 1-30
  'at3BwiaH', // Blitz, Open, boards 31+
  'rsPSCskS', // Blitz, Women
  'PVuyLaQd', // Blitz, Open, knockout
  'ohoeQnUv', // Blitz, Women, knockout
]

/**
 * The history drops the first of these 90 days after its last round. Stop just
 * before, or they would be fetched again. This file can be removed after that.
 */
const RECOVER_UNTIL = Date.UTC(2027, 2, 28)

/** A tournament that Lichess has removed may not break the calendar. */
async function fetchUnlessRemoved(id: string): Promise<ChessTourWithRounds[]> {
  try {
    return [await fetchTournament(id)]
  } catch (error) {
    if (error instanceof Error && error.cause === 404) return []
    throw error
  }
}

/** Missed tournaments that are neither listed by Lichess nor saved yet. */
export async function fetchMissed(
  listed: ChessTourWithRounds[]
): Promise<ChessTourWithRounds[]> {
  if (Date.now() >= RECOVER_UNTIL) return []

  const known = new Set([
    ...listed.map(({ tour }) => tour.id),
    ...getSavedIds(),
  ])
  const missing = MISSED.filter(id => !known.has(id))
  return (await Promise.all(missing.map(fetchUnlessRemoved))).flat()
}
