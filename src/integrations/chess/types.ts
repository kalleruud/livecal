export type TimeControl = 'classical' | 'rapid' | 'blitz'

export type GroupBy = 'round' | 'game'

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
}

export interface ChessRoundResponse {
  games?: Array<{
    id: string
    /** Missing until Lichess knows at least one of the players */
    players?: Array<Omit<ChessPlayer, 'name'> & { name?: string | null }>
    status?: string
  }>
}

export interface ChessTournament extends ChessTourWithRounds {
  players: ChessPlayer[]
  /** Games by round ID. A round without published pairings has no games. */
  games: Map<string, ChessGame[]>
  /** Merged rounds where some board sections still lack pairings */
  incompleteRounds?: Set<string>
}

export interface ChessParams {
  timeControls?: string[]
  nationalities?: string[]
  /** FIDE IDs */
  players?: string[]
  groupBy: GroupBy
}
