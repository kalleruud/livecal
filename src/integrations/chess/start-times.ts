import {
  type Clock,
  getTimeControls,
  isTiebreak,
  parseClock,
} from './time-control.ts'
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

/** Moves before the second period, as in "90 min / 40 moves + 30 min" */
const FIRST_PERIOD_MOVES = 40
/** Moves in each period after that, except the last one */
const LATER_PERIOD_MOVES = 20

/** Clocks often add a new period some moves late */
const PERIOD_DELAY_MOVES = 3

/** Boards differ in when they add the first increment */
const CLOCK_TOLERANCE = MINUTE

/** Classical rounds keep to the schedule, but their broadcasts run behind it. */
function canRunLate(tour: ChessTour): boolean {
  return !getTimeControls(tour).includes('classical')
}

export function isFinished({ status }: { status?: string }): boolean {
  return Boolean(status && status !== '*')
}

/** Moves played by both sides, from the FEN move number and side to move */
function countMoves(fen: string): number {
  const [, side, , , , moveNumber] = fen.split(' ')
  return (Number(moveNumber) - 1) * 2 + (side === 'b' ? 1 : 0)
}

function hasMoves({ fen }: ChessBoard): boolean {
  return fen !== undefined && countMoves(fen) >= 2
}

/** Time used by one player, in milliseconds */
function getPlayerTime(
  { minutes, laterMinutes = [], increment, incrementFrom = 1 }: Clock,
  moves: number,
  remaining: number
): number {
  const isAdded = (part: number, index: number) => {
    const movesSince = moves - FIRST_PERIOD_MOVES - index * LATER_PERIOD_MOVES
    return (
      movesSince > PERIOD_DELAY_MOVES ||
      (movesSince >= 0 && remaining >= (part * MINUTE) / 2)
    )
  }
  const notAdded = laterMinutes
    .filter((part, index) => !isAdded(part, index))
    .reduce((sum, part) => sum + part, 0)
  const incrementCount = Math.max(moves - incrementFrom + 1, 0)
  return (
    (minutes - notAdded) * MINUTE +
    incrementCount * increment * 1000 -
    remaining
  )
}

/**
 * Time used by both players according to their clocks, in milliseconds.
 * Missing when the clocks do not fit the time control.
 */
function getTimeUsed(tour: ChessTour, board: ChessBoard): number | undefined {
  const clock = parseClock(tour.info?.tc ?? '')
  const clocks = board.players?.map(player => player.clock)
  if (!clock || !board.fen || clocks?.length !== 2) return undefined

  const [white, black] = clocks
  if (white === undefined || black === undefined || !hasMoves(board)) {
    return undefined
  }

  const halfMoves = countMoves(board.fen)
  // Lichess reports the remaining time in hundredths of a second
  const used =
    getPlayerTime(clock, Math.ceil(halfMoves / 2), white * 10) +
    getPlayerTime(clock, Math.floor(halfMoves / 2), black * 10)
  return used < -CLOCK_TOLERANCE ? undefined : Math.max(used, 0)
}

/** Real length of a finished game in whole minutes, given in milliseconds. */
export function measureGame(
  tour: ChessTour,
  round: ChessRound,
  board: ChessBoard
): number | undefined {
  // "Blitz 3+2, Rapid 15+10" does not say which clock the game uses
  const isClockKnown = getTimeControls(tour).length === 1 && !isTiebreak(round)
  if (!isFinished(board) || !isClockKnown) return undefined

  const used = getTimeUsed(tour, board)
  return used === undefined
    ? undefined
    : Math.max(Math.ceil(used / MINUTE), 1) * MINUTE
}

/** Clocks only tell the start when all boards started together */
function canUseClocks(tour: ChessTour, boards: ChessBoard[]): boolean {
  // "Blitz 3+2, Rapid 15+10" does not say which clock the round uses
  if (!canRunLate(tour) || getTimeControls(tour).length !== 1) return false

  // Knockout matches can have several games, one after the other, in a round
  const players = boards
    .filter(hasMoves)
    .flatMap(board => board.players ?? [])
    .flatMap(({ fideId, name }) => fideId ?? name ?? [])
  return new Set(players).size === players.length
}

export interface LiveStart {
  startedAt: number
  /** Number of games behind the estimate */
  boardCount: number
}

/**
 * Lichess only publishes the planned start. All games of a round start
 * together, so count back from now by the time used in the ongoing games.
 */
export function detectLiveStart(
  tour: ChessTour,
  boards: ChessBoard[],
  fetchedAt: number
): LiveStart | undefined {
  if (!canUseClocks(tour, boards)) return undefined

  const starts = boards
    .filter(board => board.status === '*' && board.thinkTime !== undefined)
    .flatMap(board => {
      const used = getTimeUsed(tour, board)
      if (used === undefined) return []
      return [fetchedAt - (board.thinkTime ?? 0) * 1000 - used]
    })
    .sort((a, b) => a - b)
  const startedAt = starts[Math.floor(starts.length / 2)]
  return startedAt === undefined
    ? undefined
    : { startedAt, boardCount: starts.length }
}

/** Count back from the end of a finished round by its longest game. */
export function detectFinishedStart(
  tour: ChessTour,
  round: ChessRound,
  boards: ChessBoard[]
): number | undefined {
  if (!round.finishedAt || !canUseClocks(tour, boards)) return undefined
  if (boards.some(board => board.status === '*')) return undefined

  // Any game without clocks could be the longest one
  const durations = boards
    .filter(hasMoves)
    .map(board => getTimeUsed(tour, board) ?? NaN)
  const longest = Math.max(...durations)
  return Number.isFinite(longest) ? round.finishedAt - longest : undefined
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
      const isPlausible = (time: number) =>
        time - plannedAt <= MAX_DELAY && time < (finishedAt ?? Infinity)
      // Rounds planned for the same time are played in parallel
      const afterPrevious =
        previous.plannedAt < plannedAt
          ? (previous.finishedAt ?? 0) + ROUND_BREAK
          : 0
      start = Math.max(
        ...[plannedAt + previous.delay, afterPrevious].filter(isPlausible),
        plannedAt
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
