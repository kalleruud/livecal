import type { ChessGame, ChessRound, ChessTournament } from './types.ts'

/** Matches "| Boards 1-30" and "| Boards 31+" */
const SECTION_SUFFIX = /\s*\|?\s*Boards\s+\d+\s*(?:[-–]\s*\d+|\+)/i

function mergeSections(sections: ChessTournament[]): ChessTournament {
  // A fixed base keeps event UIDs stable when Lichess reorders its list
  const sorted = sections.toSorted((a, b) => a.tour.id.localeCompare(b.tour.id))
  const [base, ...others] = sorted as [ChessTournament, ...ChessTournament[]]

  const games = new Map<string, ChessGame[]>()
  const incompleteRounds = new Set<string>()
  const matchedRounds = new Set<string>()
  const rounds = base.rounds.map((round): ChessRound => {
    const sectionRounds = [{ round, games: base.games.get(round.id) ?? [] }]
    for (const section of others) {
      // Start times can differ a little between sections
      const sameName = section.rounds.filter(
        r => r.name === round.name && !matchedRounds.has(r.id)
      )
      const match =
        sameName.find(r => r.startsAt === round.startsAt) ?? sameName[0]
      if (!match) continue
      matchedRounds.add(match.id)
      sectionRounds.push({
        round: match,
        games: section.games.get(match.id) ?? [],
      })
    }

    games.set(
      round.id,
      sectionRounds.flatMap(section => section.games)
    )
    if (
      sectionRounds.some(section => section.games.length === 0) &&
      !sectionRounds.some(section => section.round.finishedAt)
    ) {
      incompleteRounds.add(round.id)
    }
    const allFinished = sectionRounds.every(s => s.round.finishedAt)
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
    incompleteRounds,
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
