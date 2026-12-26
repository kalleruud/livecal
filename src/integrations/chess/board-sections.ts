import type { ChessGame, ChessRound, ChessTournament } from './types.ts'

/** Matches "| Boards 1-30" and "| Boards 31+" */
const SECTION_SUFFIX = /\s*\|?\s*Boards\s+\d+\s*(?:[-–]\s*\d+|\+)/i

function mergeSections(sections: ChessTournament[]): ChessTournament {
  // A fixed base keeps event UIDs stable when Lichess reorders its list
  const sorted = sections.toSorted((a, b) => a.tour.id.localeCompare(b.tour.id))
  const [base, ...others] = sorted as [ChessTournament, ...ChessTournament[]]

  const games = new Map<string, ChessGame[]>()
  const matchedRounds = new Set<string>()
  const rounds = base.rounds.map((round): ChessRound => {
    const matches = others.flatMap(section =>
      section.rounds
        .filter(r => r.name === round.name && r.startsAt === round.startsAt)
        .map(r => ({ round: r, games: section.games.get(r.id) ?? [] }))
    )
    for (const match of matches) matchedRounds.add(match.round.id)
    games.set(round.id, [
      ...(base.games.get(round.id) ?? []),
      ...matches.flatMap(match => match.games),
    ])
    const allFinished = matches.every(match => match.round.finishedAt)
    return {
      ...round,
      finishedAt: allFinished ? round.finishedAt : undefined,
    }
  })

  // Keep rounds that only exist in one section
  for (const section of others) {
    for (const round of section.rounds) {
      if (matchedRounds.has(round.id)) continue
      rounds.push(round)
      games.set(round.id, section.games.get(round.id) ?? [])
    }
  }

  const players = new Map(
    sorted
      .flatMap(section => section.players)
      .map(player => [player.fideId ?? player.name, player])
  )

  return {
    tour: { ...base.tour, name: base.tour.name.replace(SECTION_SUFFIX, '') },
    rounds,
    players: [...players.values()],
    games,
  }
}

/**
 * Lichess splits large events into board ranges and may list the same players
 * in each. Merge them so that every round appears once.
 */
export function mergeBoardSections(
  tournaments: ChessTournament[]
): ChessTournament[] {
  const byName = Map.groupBy(tournaments, ({ tour }) =>
    tour.name.replace(SECTION_SUFFIX, '')
  )
  return [...byName.values()].flatMap(group =>
    group.length > 1 && group.every(t => SECTION_SUFFIX.test(t.tour.name))
      ? [mergeSections(group)]
      : group
  )
}
