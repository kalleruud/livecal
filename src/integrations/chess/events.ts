import type { IcsEvent } from 'ts-ics'
import { mergeBoardSections } from './board-sections.ts'
import { estimateRoundDuration, getTimeControls } from './time-control.ts'
import type {
  ChessGame,
  ChessParams,
  ChessPlayer,
  ChessRound,
  ChessTour,
  ChessTournament,
} from './types.ts'

const MAX_LISTED = 20

type PersonFilter = Pick<ChessParams, 'nationalities' | 'players'>

export function hasPersonFilter(params: PersonFilter): boolean {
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

function isFinished(game: ChessGame): boolean {
  return Boolean(game.status && game.status !== '*')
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
    info?.tc && `Time control: ${info.tc}`,
    info?.format && `Format: ${info.format}`,
  ]
    .filter(Boolean)
    .join('\n')
}

/** Estimated end, but never later than the start of the next round. */
function estimateEnd(
  { tour, rounds }: ChessTournament,
  startsAt: number
): Date {
  const laterStarts = rounds
    .map(round => round.startsAt ?? 0)
    .filter(start => start > startsAt)
  return new Date(
    Math.min(startsAt + estimateRoundDuration(tour), ...laterStarts)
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
  const games = tournament.games.get(round.id) ?? []
  const matchingGames = games.filter(game =>
    game.players.some(player => matchesPlayer(player, params))
  )
  const expected = tournament.players.filter(player =>
    matchesPlayer(player, params)
  )

  // The pairings are known, but nobody selected plays this round
  if (games.length > 0 && matchingGames.length === 0) return []
  if (games.length === 0 && hasPersonFilter(params) && expected.length === 0) {
    return []
  }

  const common = {
    stamp: { date: new Date() },
    start: { date: new Date(round.startsAt) },
    end: { date: estimateEnd(tournament, round.startsAt) },
    location: tour.info?.location,
  }
  const details = describeTour(tour, round)

  if (params.groupBy === 'game' && matchingGames.length > 0) {
    return matchingGames.map(game => ({
      ...common,
      uid: `lichess-game-${game.id}`,
      summary: `${isFinished(game) ? '✅' : '♟️'} ${formatGame(game, shortName)}`,
      description: `${formatGame(game, describePlayer)}\n\n${details}`,
      url: game.url,
    }))
  }

  const list =
    matchingGames.length > 0
      ? formatList(
          'Games:',
          matchingGames.map(game => formatGame(game, describePlayer))
        )
      : formatList(
          expected.length > 0
            ? 'Pairings not published. Expected players:'
            : 'Pairings not published.',
          expected
            .toSorted((a, b) => (b.rating ?? 0) - (a.rating ?? 0))
            .map(describePlayer)
        )

  return [
    {
      ...common,
      uid: `lichess-round-${round.id}`,
      summary: `${round.finishedAt ? '✅' : '♟️'} ${tour.name} – ${round.name}`,
      description: `${details}\n\n${list}`,
      url: round.url,
    },
  ]
}

/**
 * Transform tournaments into one event per round or per game. In game mode, a
 * round without pairings keeps its round event until the games are known.
 */
export function tournamentsToEvents(
  tournaments: ChessTournament[],
  params: ChessParams
): IcsEvent[] {
  const matching = tournaments.filter(({ tour }) =>
    matchesTimeControl(tour, params)
  )
  return mergeBoardSections(matching).flatMap(tournament =>
    tournament.rounds.flatMap(round => roundToEvents(tournament, round, params))
  )
}
