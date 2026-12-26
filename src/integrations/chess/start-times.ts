import { getTimeControls, parseClock } from './time-control.ts'
import type {
  ChessBoard,
  ChessRound,
  ChessTour,
  ChessTournament,
} from './types.ts'

const MINUTE = 60 * 1000

/** Rounds further apart than this belong to different sessions */
const SESSION_GAP = 3 * 60 * MINUTE

/** Time to publish pairings and seat players after the previous round */
const ROUND_BREAK = 10 * MINUTE

/** Larger deviations are bad data rather than late rounds */
const MAX_DELAY = 3 * 60 * MINUTE

/** Delays are rounded down to this, so refreshes do not move events around */
const DELAY_STEP = 5 * MINUTE

/** Classical rounds keep to the schedule, but their broadcasts run behind it. */
function canRunLate(tour: ChessTour): boolean {
  return !getTimeControls(tour).includes('classical')
}

/** Moves played by both sides, from the FEN move number and side to move */
function countMoves(fen: string): number {
  const [, side, , , , moveNumber] = fen.split(' ')
  return (Number(moveNumber) - 1) * 2 + (side === 'b' ? 1 : 0)
}

/** Time used by both players according to their clocks, in milliseconds */
function getTimeUsed(tour: ChessTour, board: ChessBoard): number | undefined {
  const clock = parseClock(tour.info?.tc ?? '')
  const clocks = board.players?.map(player => player.clock)
  if (!clock || !board.fen || clocks?.length !== 2) return undefined

  const [white, black] = clocks
  const moves = countMoves(board.fen)
  if (white === undefined || black === undefined || !(moves >= 2)) {
    return undefined
  }

  // Lichess reports the remaining time in hundredths of a second
  const remaining = (white + black) * 10
  const available = 2 * clock.minutes * MINUTE + moves * clock.increment * 1000
  return Math.max(available - remaining, 0)
}

/**
 * Lichess only publishes the planned start. All games of a round start
 * together, so the clocks tell when that was: count back from now for games in
 * progress, or from the end of the round for the longest game.
 */
export function detectStart(
  tour: ChessTour,
  round: ChessRound,
  boards: ChessBoard[],
  fetchedAt: number
): number | undefined {
  if (!canRunLate(tour)) return undefined

  const liveStarts = boards
    .filter(board => board.status === '*' && board.thinkTime !== undefined)
    .flatMap(board => {
      const used = getTimeUsed(tour, board)
      if (used === undefined) return []
      return [fetchedAt - (board.thinkTime ?? 0) * 1000 - used]
    })
    .sort((a, b) => a - b)
  if (liveStarts.length > 0) {
    return liveStarts[Math.floor(liveStarts.length / 2)]
  }

  if (!round.finishedAt || boards.some(board => board.status === '*')) {
    return undefined
  }
  const durations = boards.flatMap(board => getTimeUsed(tour, board) ?? [])
  if (durations.length === 0) return undefined
  return round.finishedAt - Math.max(...durations)
}

/**
 * Move rounds to when they really started. A delay carries over to the
 * remaining rounds of the session, because they cannot start before the
 * previous one has finished.
 */
export function adjustStartTimes(tournament: ChessTournament): ChessTournament {
  if (!canRunLate(tournament.tour)) return tournament

  const delays = new Map<string, number>()
  let previous: {
    plannedAt: number
    finishedAt?: number
    delay: number
  } | null = null

  const planned = tournament.rounds
    .flatMap(({ id, startsAt, finishedAt }) =>
      startsAt ? [{ id, plannedAt: startsAt, finishedAt }] : []
    )
    .sort((a, b) => a.plannedAt - b.plannedAt)

  for (const { id, plannedAt, finishedAt } of planned) {
    const isSameSession: boolean =
      previous !== null && plannedAt - previous.plannedAt <= SESSION_GAP
    const detected = tournament.pairings.get(id)?.startedAt

    let start = plannedAt
    if (detected && Math.abs(detected - plannedAt) <= MAX_DELAY) {
      start = detected
    } else if (previous && isSameSession) {
      start = Math.max(
        plannedAt + previous.delay,
        (previous.finishedAt ?? 0) + ROUND_BREAK
      )
    }

    const delay =
      Math.floor(Math.max(start - plannedAt, 0) / DELAY_STEP) * DELAY_STEP
    delays.set(id, delay)
    previous = { plannedAt, finishedAt, delay }
  }

  return {
    ...tournament,
    rounds: tournament.rounds.map(round => {
      const delay = delays.get(round.id)
      if (!round.startsAt || !delay) return round
      return {
        ...round,
        startsAt: round.startsAt + delay,
        minutesLate: delay / MINUTE,
      }
    }),
  }
}
