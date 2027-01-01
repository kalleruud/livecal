import request, { type RequestOptions } from '../../server/cache.ts'
import {
  detectFinishedStart,
  detectLiveStart,
  type LiveStart,
  measureGame,
} from './start-times.ts'
import type {
  ChessPairings,
  ChessPlayer,
  ChessRound,
  ChessRoundResponse,
  ChessTour,
  ChessTourWithRounds,
} from './types.ts'

const INTEGRATION_ID = 'chess'
const BASE_URL = 'https://lichess.org'

/** Lichess sorts active tournaments by tier, so 100 covers all high tiers. */
const TOURNAMENT_LIMIT = 100
const MIN_TIER = 4

/**
 * Lichess has no organiser field, so the name decides. The wording has varied:
 * "FIDE World Rapid & Blitz Championships 2026 | Rapid | Women" and
 * "2023 FIDE Women's World Blitz Championship". The team and youth events have
 * similar names, but are other championships.
 */
const CHAMPIONSHIP =
  /^(?:\d{4} )?FIDE (?:Women's )?World (?:Rapid|Blitz|Rapid ?(?:&|and) ?Blitz) (?:Chess )?Championships?\b(?!.*\b[GOU]\d)/i

/** Whether this is a part of the World Rapid & Blitz Championships */
export function isWorldRapidBlitz({ name, tier = 0 }: ChessTour): boolean {
  return tier >= MIN_TIER && CHAMPIONSHIP.test(name)
}

const REQUEST_SPACING_MS = 300
const REQUEST_TIMEOUT_MS = 15_000
/** After a rate limit or an unreachable server */
const PAUSE_MS = 60_000

/** Schedules, pairings and clocks change during play */
export const LIVE_MAX_AGE_MS = 5 * 60 * 1000
/** Rounds starting this soon may already have pairings */
const PAIRING_WINDOW_MS = 2 * 60 * 60 * 1000
/** Results can arrive after the round is marked as finished */
const RESULTS_WINDOW_MS = 2 * 60 * 60 * 1000
/** Some rounds are never marked as finished */
const MAX_ROUND_MS = 12 * 60 * 60 * 1000

let queue: Promise<unknown> = Promise.resolve()
let lastRequestAt = 0
let pausedUntil = 0

/** Results of finished rounds rarely change, so they outlive the disk cache. */
const finishedRounds = new Map<string, ChessPairings>()

/** Starts found during play, which are the most reliable ones */
const liveStarts = new Map<string, LiveStart>()

/** Forget the request pause and known rounds. Used by tests. */
export function resetState(): void {
  lastRequestAt = 0
  pausedUntil = 0
  finishedRounds.clear()
  liveStarts.clear()
}

/** Fetch with the spacing, identification and back-off that Lichess asks for. */
async function politeFetch(url: string): Promise<Response> {
  if (Date.now() < pausedUntil) {
    throw new Error('Lichess is busy or unreachable, try again in a minute')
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
    if (response.status === 429) pausedUntil = Date.now() + PAUSE_MS
    // Read the body here, so that a connection lost halfway counts as a failure
    const { status, statusText } = response
    return new Response(await response.text(), { status, statusText })
  } catch (error) {
    pausedUntil = Date.now() + PAUSE_MS
    throw error
  } finally {
    lastRequestAt = Date.now()
  }
}

/** Lichess allows one request at a time, across all calendar requests. */
function requestInTurn<T extends object>(
  path: string,
  options: Omit<RequestOptions<T>, 'fetcher'> & {
    fetcher?: RequestOptions<T>['fetcher']
  } = {}
): Promise<T> {
  const result = queue.then(() =>
    request<T>(`${BASE_URL}${path}`, INTEGRATION_ID, {
      fetcher: politeFetch,
      ...options,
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

/** Active and upcoming championship tournaments with their rounds. */
export async function fetchTournaments(): Promise<ChessTourWithRounds[]> {
  const all = await requestInTurn(`/api/broadcast?nb=${TOURNAMENT_LIMIT}`, {
    parse: parseNdjson<ChessTourWithRounds>,
    maxAge: LIVE_MAX_AGE_MS,
  })

  const activeRounds = new Set(all.flatMap(t => t.rounds.map(r => r.id)))
  for (const known of [finishedRounds, liveStarts]) {
    for (const id of known.keys()) {
      if (!activeRounds.has(id)) known.delete(id)
    }
  }

  return all.filter(({ tour }) => isWorldRapidBlitz(tour))
}

/** Also works for tournaments that Lichess no longer lists. */
export function fetchTournament(id: string): Promise<ChessTourWithRounds> {
  return requestInTurn<ChessTourWithRounds>(`/api/broadcast/${id}`)
}

/** Empty until Lichess knows the participants. */
export function fetchPlayers(tourId: string): Promise<ChessPlayer[]> {
  return requestInTurn<ChessPlayer[]>(`/broadcast/${tourId}/players`)
}

/** Clocks are only meaningful together with the time they were read. */
async function fetchWithTimestamp(url: string): Promise<Response> {
  const response = await politeFetch(url)
  if (!response.ok) return response
  return Response.json({ fetchedAt: Date.now(), body: await response.json() })
}

/** Whether pairings, clocks or results may still change */
export function isLive({ startsAt, finishedAt }: ChessRound): boolean {
  const now = Date.now()
  if (finishedAt) return now - finishedAt < RESULTS_WINDOW_MS
  if (!startsAt) return true
  return startsAt - now <= PAIRING_WINDOW_MS && now - startsAt < MAX_ROUND_MS
}

/** Has no games until the pairings are published. */
export async function fetchPairings(
  tour: ChessTour,
  round: ChessRound
): Promise<ChessPairings> {
  const known = finishedRounds.get(round.id)
  if (known) return known

  const { fetchedAt, body } = await requestInTurn<{
    fetchedAt: number
    body: ChessRoundResponse
  }>(`/api/broadcast/-/-/${round.id}`, {
    fetcher: fetchWithTimestamp,
    maxAge: isLive(round) ? LIVE_MAX_AGE_MS : undefined,
  })
  const boards = body.games ?? []
  const isNamed = (player: { name?: string | null }) => Boolean(player.name)
  const games = boards
    .filter(({ players }) => players?.some(isNamed))
    .map(board => ({
      id: board.id,
      url: `${round.url}/${board.id}`,
      players: (board.players ?? []).map(
        ({ name, title, rating, fideId, fed }) => ({
          name: name || 'TBD',
          title,
          rating,
          fideId,
          fed,
        })
      ),
      status: board.status,
      duration: measureGame(tour, round, board),
    }))
  const isEveryBoardNamed = boards.every(
    ({ players }) => players?.length && players.every(isNamed)
  )

  // One wrong clock matters more once most games are done
  const liveStart = detectLiveStart(tour, boards, fetchedAt)
  const knownBoardCount = liveStarts.get(round.id)?.boardCount ?? 0
  if (liveStart && liveStart.boardCount >= knownBoardCount) {
    liveStarts.set(round.id, liveStart)
  }

  const pairings = {
    games,
    startedAt:
      liveStarts.get(round.id)?.startedAt ??
      detectFinishedStart(tour, round, boards),
    isComplete:
      games.length > 0 && (Boolean(round.finishedAt) || isEveryBoardNamed),
  }

  const hasAllResults =
    games.length > 0 && games.every(({ status }) => status && status !== '*')
  if (round.finishedAt && hasAllResults) finishedRounds.set(round.id, pairings)

  return pairings
}
