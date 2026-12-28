export type TimeControl = 'classical' | 'rapid' | 'blitz'

/** Tournament ("broadcast") as returned by the Lichess API */
export interface ChessTour {
  id: string
  name: string
  url: string
  /** Lichess importance rank: 3 = normal, 4 = high, 5 = best */
  tier?: number
  info?: {
    /** Free text, e.g. "90 min + 30 sec / move" */
    tc?: string
    /** Often left at "standard", even for rapid and blitz events */
    fideTC?: 'standard' | 'rapid' | 'blitz'
    format?: string
    location?: string
  }
}

export interface ChessRound {
  id: string
  name: string
  url: string
  /** Unix milliseconds. Missing when the time is unknown. */
  startsAt?: number
  finishedAt?: number
  /** Set when `startsAt` was moved from the planned time */
  minutesLate?: number
}

export interface ChessTourWithRounds {
  tour: ChessTour
  rounds: ChessRound[]
}

export interface ChessPlayer {
  name: string
  title?: string
  rating?: number
  fideId?: number
  /** FIDE federation code, e.g. "NOR" */
  fed?: string
}

export interface ChessGame {
  id: string
  url: string
  /** White first, then black */
  players: ChessPlayer[]
  /** "*" until the game ends, then "1-0", "0-1" or "½-½" */
  status?: string
  /** Real length of a finished game in milliseconds, if the clocks tell */
  duration?: number
}

/** A game as returned by the Lichess API */
export interface ChessBoard {
  id: string
  /** Missing until Lichess knows at least one of the players */
  players?: Array<
    Omit<ChessPlayer, 'name'> & {
      name?: string | null
      /** Remaining time in hundredths of a second */
      clock?: number
    }
  >
  status?: string
  /** Current position */
  fen?: string
  /** Seconds since the last move in an ongoing game */
  thinkTime?: number
}

export interface ChessRoundResponse {
  games?: ChessBoard[]
}

export interface ChessPairings {
  games: ChessGame[]
  /** False while some boards still lack players */
  isComplete: boolean
  /** Real start time according to the clocks, if known */
  startedAt?: number
}

export interface ChessTournament extends ChessTourWithRounds {
  players: ChessPlayer[]
  /** By round ID. Only rounds near or past their start time are included. */
  pairings: Map<string, ChessPairings>
}

export interface ChessParams {
  timeControls?: string[]
  nationalities?: string[]
  /** FIDE IDs */
  players?: string[]
  /** One event per game once pairings exist, instead of one per round */
  showGames?: boolean
}
