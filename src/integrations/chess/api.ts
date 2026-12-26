import request from '../../server/cache.ts'
import type {
  ChessPairings,
  ChessPlayer,
  ChessRound,
  ChessRoundResponse,
  ChessTourWithRounds,
} from './types.ts'

const INTEGRATION_ID = 'chess'
const BASE_URL = 'https://lichess.org'

/** Lichess sorts active tournaments by tier, so 100 covers all high tiers. */
const TOURNAMENT_LIMIT = 100
const MIN_TIER = 4

const REQUEST_SPACING_MS = 300
const REQUEST_TIMEOUT_MS = 15_000
const RATE_LIMIT_PAUSE_MS = 60_000

let queue: Promise<unknown> = Promise.resolve()
let lastRequestAt = 0
let pausedUntil = 0

/** Results of finished rounds rarely change, so they outlive the disk cache. */
const finishedRounds = new Map<string, ChessPairings>()

/** Forget the rate limit pause and finished rounds. Used by tests. */
export function resetState(): void {
  lastRequestAt = 0
  pausedUntil = 0
  finishedRounds.clear()
}

/** Fetch with the spacing, identification and back-off that Lichess asks for. */
async function politeFetch(url: string): Promise<Response> {
  if (Date.now() < pausedUntil) {
    throw new Error('Lichess rate limit reached, try again in a minute')
  }

  const wait = lastRequestAt + REQUEST_SPACING_MS - Date.now()
  if (wait > 0) await Bun.sleep(wait)

  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': process.env.LICHESS_USER_AGENT || 'ics-calendar-server',
        'Accept-Language': 'en',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (response.status === 429) pausedUntil = Date.now() + RATE_LIMIT_PAUSE_MS
    return response
  } finally {
    lastRequestAt = Date.now()
  }
}

/** Lichess allows one request at a time, across all calendar requests. */
function requestInTurn<T extends object>(
  path: string,
  parse?: (text: string) => T
): Promise<T> {
  const result = queue.then(() =>
    request<T>(`${BASE_URL}${path}`, INTEGRATION_ID, {
      fetcher: politeFetch,
      parse,
    })
  )
  queue = result.catch(() => {})
  return result
}

function parseNdjson<T>(text: string): T[] {
  return text
    .split('\n')
    .filter(line => line.trim())
    .map(line => JSON.parse(line) as T)
}

/** Active and upcoming high-tier tournaments with their rounds. */
export async function fetchTournaments(): Promise<ChessTourWithRounds[]> {
  const all = await requestInTurn(
    `/api/broadcast?nb=${TOURNAMENT_LIMIT}`,
    text => parseNdjson<ChessTourWithRounds>(text)
  )

  const activeRounds = new Set(all.flatMap(t => t.rounds.map(r => r.id)))
  for (const id of finishedRounds.keys()) {
    if (!activeRounds.has(id)) finishedRounds.delete(id)
  }

  return all.filter(({ tour }) => (tour.tier ?? 0) >= MIN_TIER)
}

/** Empty until Lichess knows the participants. */
export function fetchPlayers(tourId: string): Promise<ChessPlayer[]> {
  return requestInTurn<ChessPlayer[]>(`/broadcast/${tourId}/players`)
}

/** Has no games until the pairings are published. */
export async function fetchPairings(round: ChessRound): Promise<ChessPairings> {
  const known = finishedRounds.get(round.id)
  if (known) return known

  const { games: boards = [] } = await requestInTurn<ChessRoundResponse>(
    `/api/broadcast/-/-/${round.id}`
  )
  const isNamed = (player: { name?: string | null }) => Boolean(player.name)
  const games = boards
    .filter(({ players }) => players?.some(isNamed))
    .map(({ id, players = [], status }) => ({
      id,
      url: `${round.url}/${id}`,
      players: players.map(player => ({
        ...player,
        name: player.name || 'TBD',
      })),
      status,
    }))
  const isEveryBoardNamed = boards.every(
    ({ players }) => players?.length && players.every(isNamed)
  )
  const pairings = {
    games,
    isComplete:
      games.length > 0 && (Boolean(round.finishedAt) || isEveryBoardNamed),
  }

  // Results can arrive after the round is marked as finished
  const hasAllResults =
    games.length > 0 && games.every(({ status }) => status && status !== '*')
  if (round.finishedAt && hasAllResults) finishedRounds.set(round.id, pairings)

  return pairings
}
