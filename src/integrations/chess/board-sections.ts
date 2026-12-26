import type { ChessPairings, ChessRound, ChessTournament } from './types.ts'

/** Matches "| Boards 1-30" and "| Boards 31+" */
const SECTION_SUFFIX = /\s*\|?\s*Boards\s+(\d+)\s*(?:[-–]\s*(\d+)|\+)/i

/** Sections of one round may start a little apart */
const START_TOLERANCE_MS = 30 * 60 * 1000

/** Whether a board number belongs to this part of a split event */
export function isBoardInSection(tourName: string, board: number): boolean {
  const [, first, last] = SECTION_SUFFIX.exec(tourName) ?? []
  return board >= Number(first ?? 1) && board <= Number(last ?? Infinity)
}

interface SectionRound {
  section: ChessTournament
  round: ChessRound
}

function isSameRound(a: ChessRound, b: ChessRound): boolean {
  if (a.name !== b.name) return false
  if (!a.startsAt || !b.startsAt) return true
  return Math.abs(a.startsAt - b.startsAt) <= START_TOLERANCE_MS
}

function groupRounds(sections: ChessTournament[]): SectionRound[][] {
  const groups: SectionRound[][] = []
  for (const section of sections) {
    for (const round of section.rounds) {
      const group = groups.find(
        entries =>
          entries.every(entry => entry.section !== section) &&
          entries.every(entry => isSameRound(entry.round, round))
      )
      if (group) group.push({ section, round })
      else groups.push([{ section, round }])
    }
  }
  return groups
}

function getPlannedStart(entries: SectionRound[]): number | undefined {
  return entries.find(({ round }) => round.startsAt)?.round.startsAt
}

function mergePairings(
  entries: SectionRound[],
  sectionCount: number
): ChessPairings {
  const pairings = entries.map(({ section, round }) =>
    section.pairings.get(round.id)
  )
  const games = pairings.flatMap(p => p?.games ?? [])
  const plannedAt = getPlannedStart(entries)
  const delays = entries.flatMap(({ section, round }) => {
    const startedAt = section.pairings.get(round.id)?.startedAt
    return startedAt && round.startsAt ? [startedAt - round.startsAt] : []
  })
  const isPlayed = entries.some(({ round }) => round.finishedAt)
  const isEverySectionPublished =
    entries.length === sectionCount && pairings.every(p => p?.isComplete)

  return {
    games,
    isComplete: games.length > 0 && (isPlayed || isEverySectionPublished),
    startedAt:
      plannedAt && delays.length > 0
        ? plannedAt + Math.min(...delays)
        : undefined,
  }
}

function mergeSections(sections: ChessTournament[]): ChessTournament {
  // A fixed order keeps event UIDs stable when Lichess reorders its list
  const sorted = sections.toSorted((a, b) => a.tour.id.localeCompare(b.tour.id))
  const [base] = sorted as [ChessTournament, ...ChessTournament[]]

  const pairings = new Map<string, ChessPairings>()
  const rounds = groupRounds(sorted).map((entries): ChessRound => {
    const [first] = entries as [SectionRound, ...SectionRound[]]
    const finishTimes = entries.map(({ round }) => round.finishedAt ?? Infinity)
    const finishedAt = Math.max(...finishTimes)

    pairings.set(first.round.id, mergePairings(entries, sections.length))
    return {
      ...first.round,
      startsAt: getPlannedStart(entries),
      finishedAt: Number.isFinite(finishedAt) ? finishedAt : undefined,
    }
  })

  const players = new Map(
    sorted
      .flatMap(section => section.players)
      .map(player => [player.fideId ?? player.name, player])
  )

  return {
    tour: { ...base.tour, name: base.tour.name.replace(SECTION_SUFFIX, '') },
    rounds,
    players: [...players.values()],
    pairings,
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
