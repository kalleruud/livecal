import type { ChessGame, ChessPairings, ChessTournament } from './types.ts'

/** Same players with the same colours */
function getPairingKey({ players }: ChessGame): string {
  return players.map(player => player.fideId ?? player.name).join('-')
}

function isUnplayed({ games, startedAt }: ChessPairings): boolean {
  return (
    startedAt === undefined &&
    games.every(({ status }) => !status || status === '*')
  )
}

/**
 * Organisers sometimes fill the next round with a copy of the current one until
 * the real pairings are ready. Treat such a round as not published. A single
 * game may be a genuine rematch, so it is kept.
 */
export function dropCopiedPairings(
  tournament: ChessTournament
): ChessTournament {
  const pairings = new Map(tournament.pairings)
  const rounds = tournament.rounds
    .filter(round => round.startsAt)
    .toSorted((a, b) => (a.startsAt ?? 0) - (b.startsAt ?? 0))

  let previousKeys = new Set<string>()
  for (const round of rounds) {
    const current = tournament.pairings.get(round.id)
    const keys = current?.games.map(getPairingKey) ?? []

    if (
      current &&
      !round.finishedAt &&
      keys.length > 1 &&
      isUnplayed(current) &&
      keys.every(key => previousKeys.has(key))
    ) {
      pairings.set(round.id, { games: [], isComplete: false })
    }
    previousKeys = new Set(keys)
  }

  return { ...tournament, pairings }
}
