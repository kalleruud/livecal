import request from '../../server/cache.ts'
import { isLive, LIVE_MAX_AGE_MS } from './api.ts'
import { isBoardInSection } from './board-sections.ts'
import { dropCopiedPairings } from './copied-pairings.ts'
import type {
  ChessPairings,
  ChessPlayer,
  ChessRound,
  ChessTour,
  ChessTournament,
} from './types.ts'

const BASE_URL = 'https://results.fide.com/wrbc2026'

/**
 * FIDE has a separate feed for each event. Only the Swiss tournaments of the
 * World Rapid & Blitz Championships 2026 are known, by Lichess tournament ID.
 */
const FEEDS: Record<string, string> = {
  wUgQa6Qd: 'data_cup.php', // Rapid, Open, boards 1-30
  TJVFnFcL: 'data_cup.php', // Rapid, Open, boards 31+
  ZgU5O7qM: 'data_cup_women.php', // Rapid, Women
  '6IfWO9Z4': 'data_blitz.php', // Blitz, Open, boards 1-30
  at3BwiaH: 'data_blitz.php', // Blitz, Open, boards 31+
  rsPSCskS: 'data_blitz_women.php', // Blitz, Women
}

/** FIDE is optional, so it may not hold up the calendar for long */
const REQUEST_TIMEOUT_MS = 5_000
const PAUSE_MS = 5 * 60 * 1000

let pausedUntil = 0

/** Forget the request pause. Used by tests. */
export function resetFideState(): void {
  pausedUntil = 0
}

interface FideFeed {
  /** Row ID, board number, White, result, Black, link. Missing if unpaired. */
  data?: string[][]
}

interface FideBoard {
  board: number
  names: string[]
  isPlayed: boolean
}

/** Failing here lets the cache answer with its previous content. */
async function fetchOrPause(url: string): Promise<Response> {
  if (Date.now() < pausedUntil) throw new Error('FIDE failed recently')

  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'ics-calendar-server' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!response.ok) throw new Error(`FIDE responded ${response.status}`)
    // Parse here, so that lost connections and error pages count as failures
    return Response.json(await response.json())
  } catch (error) {
    pausedUntil = Date.now() + PAUSE_MS
    throw error
  }
}

/** Drops footnotes and notes: "Carlsen Magnus *)", "Xiao Tong(Qd)" */
function cleanName(name: string): string {
  return name.replace(/\*\)|\([^)]*\)/g, '').trim()
}

function parseName(html: string): string {
  return cleanName(html.replace(/<[^>]*>/g, ''))
}

function parseBoards({ data = [] }: FideFeed): FideBoard[] {
  return data.map(([, board, white = '', result = '', black = '']) => ({
    board: Number(board),
    names: [parseName(white), parseName(black)],
    isPlayed: /[\d½+]/.test(result),
  }))
}

/** FIDE and Lichess differ in commas, accents and the order of names */
function getNameKey(name: string): string {
  const words = cleanName(name)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .match(/[\p{L}\d]+/gu)
  return (words ?? []).sort().join(' ')
}

function indexByName(players: ChessPlayer[]): Map<string, ChessPlayer> {
  const index = new Map<string, ChessPlayer>()
  for (const [key, matches] of Map.groupBy(players, p => getNameKey(p.name))) {
    // Two players with the same name cannot be told apart
    if (matches.length === 1 && matches[0]) index.set(key, matches[0])
  }
  return index
}

/**
 * Returns nothing when FIDE does not cover the round, has no pairings yet or
 * fails, because the calendar works without them.
 */
export async function fetchFidePairings(
  tour: ChessTour,
  round: ChessRound,
  players: ChessPlayer[]
): Promise<ChessPairings | undefined> {
  const feed = FEEDS[tour.id]
  const roundNumber = /^Round (\d+)$/.exec(round.name)?.[1]
  if (!feed || !roundNumber || round.finishedAt) return undefined

  let boards: FideBoard[]
  try {
    boards = parseBoards(
      await request<FideFeed>(
        `${BASE_URL}/${feed}?rd=${roundNumber}`,
        'chess',
        {
          fetcher: fetchOrPause,
          maxAge: isLive(round) ? LIVE_MAX_AGE_MS : undefined,
        }
      )
    )
  } catch (error) {
    console.warn(`Continuing without FIDE pairings: ${error}`)
    return undefined
  }

  // Feeds keep the previous championship until the new one starts. A few
  // results may be real, because Lichess can lag behind the first short games.
  const playedCount = boards.filter(({ isPlayed }) => isPlayed).length
  if (playedCount * 2 > boards.length) return undefined

  const sectionBoards = boards.filter(({ board }) =>
    isBoardInSection(tour.name, board)
  )
  if (sectionBoards.length === 0) return undefined

  const playersByName = indexByName(players)
  const findPlayer = (name: string) => playersByName.get(getNameKey(name))
  return {
    games: sectionBoards.map(({ board, names }) => ({
      id: `fide-${round.id}-${board}`,
      url: round.url,
      players: names.map(name => findPlayer(name) ?? { name: name || 'TBD' }),
    })),
    // Keeps the round for players whose name did not match
    isComplete: sectionBoards.every(({ names }) =>
      names.every(name => findPlayer(name))
    ),
  }
}

/**
 * FIDE publishes pairings before the round, Lichess often only after its start.
 * Fill the rounds where Lichess has no games yet, or only a copy of the
 * previous round. Copies stay when FIDE has nothing: they can only be judged
 * reliably once all board sections are merged.
 */
export async function addFidePairings(
  tournament: ChessTournament
): Promise<ChessTournament> {
  const { tour, rounds, players } = tournament
  const published = dropCopiedPairings(tournament).pairings
  const pairings = new Map(tournament.pairings)
  for (const round of rounds) {
    if (published.get(round.id)?.games.length !== 0) continue
    const early = await fetchFidePairings(tour, round, players)
    if (early) pairings.set(round.id, early)
  }
  return { ...tournament, pairings }
}
