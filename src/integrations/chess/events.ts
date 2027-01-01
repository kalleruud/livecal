import type { IcsEvent } from 'ts-ics'
import { mergeBoardSections } from './board-sections.ts'
import { dropCopiedPairings } from './copied-pairings.ts'
import { adjustStartTimes, isFinished } from './start-times.ts'
import { estimateDuration, getTimeControls } from './time-control.ts'
import type {
  ChessGame,
  ChessPairings,
  ChessParams,
  ChessPlayer,
  ChessRound,
  ChessTour,
  ChessTournament,
} from './types.ts'

const MAX_LISTED = 20

type PersonFilter = Pick<ChessParams, 'nationalities' | 'players'>

function hasPersonFilter(params: PersonFilter): boolean {
  return Boolean(params.nationalities?.length || params.players?.length)
}

/** A player matches on nationality or identity. No filter matches everyone. */
export function matchesPlayer(
  player: ChessPlayer,
  params: PersonFilter
): boolean {
  if (!hasPersonFilter(params)) return true

  const matchesNationality = params.nationalities?.some(
    code => code.toUpperCase() === player.fed
  )
  const matchesIdentity = params.players?.includes(String(player.fideId))
  return Boolean(matchesNationality || matchesIdentity)
}

export function matchesTimeControl(
  tour: ChessTour,
  params: Pick<ChessParams, 'timeControls'>
): boolean {
  if (!params.timeControls?.length) return true
  return getTimeControls(tour).some(c => params.timeControls?.includes(c))
}

/** "Carlsen, Magnus" → "Carlsen". Names without a comma stay whole. */
function shortName(player: ChessPlayer): string {
  return player.name.replace(/,.*/, '').trim()
}

function describePlayer(player: ChessPlayer): string {
  const title = player.title ? `${player.title} ` : ''
  const details = [player.fed, player.rating].filter(Boolean).join(', ')
  return `${title}${player.name}${details ? ` (${details})` : ''}`
}

function formatGame(
  game: ChessGame,
  format: (player: ChessPlayer) => string
): string {
  const separator = isFinished(game) ? ` ${game.status} ` : ' – '
  return game.players.map(format).join(separator)
}

function formatList(title: string, lines: string[]): string {
  const hidden = lines.length - MAX_LISTED
  return [
    title,
    ...lines.slice(0, MAX_LISTED),
    ...(hidden > 0 ? [`… and ${hidden} more`] : []),
  ].join('\n')
}

function describeTour({ name, info }: ChessTour, round: ChessRound): string {
  return [
    name,
    round.name,
    round.minutesLate && `Running about ${round.minutesLate} min late`,
    info?.tc && `Time control: ${info.tc}`,
    info?.format && `Format: ${info.format}`,
  ]
    .filter(Boolean)
    .join('\n')
}

/** Lichess can take hours to close a round after its last result. */
function isRoundFinished(
  round: ChessRound,
  { games, isComplete }: ChessPairings
): boolean {
  return (
    Boolean(round.finishedAt) ||
    (isComplete && games.length > 0 && games.every(isFinished))
  )
}

/** Real length of a finished round, if known. */
function measureRound(
  tour: ChessTour,
  round: ChessRound,
  games: ChessGame[]
): number | undefined {
  // Prefer the clocks, because Lichess can close a round hours too late
  const durations = games.flatMap(({ duration }) => duration ?? [])
  if (durations.length > 0 && durations.length * 2 >= games.length) {
    // A match has several games in a row. A few repeats are errors at the source.
    const pairs = Map.groupBy(games, ({ players }) =>
      players
        .map(({ fideId, name }) => fideId ?? name)
        .sort()
        .join('-')
    )
    if (games.length < 1.5 * pairs.size) return Math.max(...durations)
    const matches = [...pairs.values()].map(match =>
      match.reduce((sum, { duration = 0 }) => sum + duration, 0)
    )
    return Math.max(...matches)
  }

  const elapsed = (round.finishedAt ?? 0) - (round.startsAt ?? 0)
  const longestPlausible = 1.5 * estimateDuration(tour, 'round')
  return elapsed > 0 && elapsed <= longestPlausible ? elapsed : undefined
}

/** Estimates never pass the start of the next round. */
function getEnd(
  { tour, rounds }: ChessTournament,
  round: ChessRound,
  kind: 'game' | 'round',
  duration?: number
): Date {
  const { startsAt = 0, finishedAt = 0 } = round
  const laterStarts = rounds
    .map(other => other.startsAt ?? 0)
    .filter(start => start > startsAt)
  return new Date(
    Math.min(
      startsAt + (duration ?? estimateDuration(tour, kind, round)),
      ...(duration === undefined ? laterStarts : []),
      ...(finishedAt > startsAt ? [finishedAt] : [])
    )
  )
}

function roundToEvents(
  tournament: ChessTournament,
  round: ChessRound,
  params: ChessParams
): IcsEvent[] {
  // Without a published time there is nothing to put in the calendar
  if (!round.startsAt) return []

  const { tour } = tournament
  const pairings = tournament.pairings.get(round.id) ?? {
    games: [],
    isComplete: false,
  }
  const { games, isComplete } = pairings
  const matchingGames = games.filter(game =>
    game.players.some(player => matchesPlayer(player, params))
  )
  const paired = new Set(
    games.flatMap(game => game.players.map(player => player.fideId))
  )
  const unpaired = isComplete
    ? []
    : tournament.players.filter(
        player =>
          matchesPlayer(player, params) &&
          !(player.fideId && paired.has(player.fideId))
      )

  // Nobody selected plays this round. Rounds are published before the
  // contestants, so without any there is nothing to tell yet.
  if (
    matchingGames.length === 0 &&
    unpaired.length === 0 &&
    (isComplete || (hasPersonFilter(params) && tournament.players.length > 0))
  ) {
    return []
  }

  const common = {
    stamp: { date: new Date() },
    start: { date: new Date(round.startsAt) },
    location: tour.info?.location ? { value: tour.info.location } : undefined,
  }
  const details = describeTour(tour, round)

  if (params.showGames && matchingGames.length > 0) {
    return matchingGames.map(game => ({
      ...common,
      end: { date: getEnd(tournament, round, 'game', game.duration) },
      uid: { value: `lichess-game-${game.id}` },
      summary: {
        value: `${isFinished(game) ? '✅' : '♟️'} ${formatGame(game, shortName)}`,
      },
      description: {
        value: `${formatGame(game, describePlayer)}\n\n${details}`,
      },
      url: { value: game.url },
    }))
  }

  const isOver = isRoundFinished(round, pairings)
  const duration = isOver ? measureRound(tour, round, games) : undefined
  return [
    {
      ...common,
      end: { date: getEnd(tournament, round, 'round', duration) },
      uid: { value: `lichess-round-${round.id}` },
      summary: {
        value: `${isOver ? '✅' : '♟️'} ${tour.name} – ${round.name}`,
      },
      description: {
        value: [
          details,
          matchingGames.length > 0 &&
            formatList(
              'Games:',
              matchingGames.map(game => formatGame(game, describePlayer))
            ),
          (unpaired.length > 0 || matchingGames.length === 0) &&
            formatList(
              unpaired.length > 0
                ? 'Pairings not published. Expected players:'
                : 'Pairings not published.',
              unpaired
                .toSorted((a, b) => (b.rating ?? 0) - (a.rating ?? 0))
                .map(describePlayer)
            ),
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
      url: { value: round.url },
    },
  ]
}

/**
 * Transform tournaments into one event per round. With `showGames`, the games
 * replace their round as soon as any of them are announced.
 */
export function tournamentsToEvents(
  tournaments: ChessTournament[],
  params: ChessParams
): IcsEvent[] {
  const matching = tournaments.filter(({ tour }) =>
    matchesTimeControl(tour, params)
  )
  return mergeBoardSections(matching)
    .map(dropCopiedPairings)
    .map(adjustStartTimes)
    .flatMap(tournament =>
      tournament.rounds.flatMap(round =>
        roundToEvents(tournament, round, params)
      )
    )
}
