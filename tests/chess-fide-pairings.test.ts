import { isolateChessHistory } from './chess-history.ts'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { generateIcsCalendar } from 'ts-ics'
import { resetState } from '../src/integrations/chess/api.ts'
import chessIntegration from '../src/integrations/chess/definition.ts'
import { tournamentsToEvents } from '../src/integrations/chess/events.ts'
import {
  addFidePairings,
  fetchFidePairings,
  resetFideState,
} from '../src/integrations/chess/fide-pairings.ts'
import type {
  ChessPairings,
  ChessParams,
  ChessPlayer,
  ChessTour,
} from '../src/integrations/chess/types.ts'
import { invalidate } from '../src/server/cache.ts'

const HOUR = 60 * 60 * 1000
const FEED = 'https://results.fide.com/wrbc2026/data_cup.php?rd=5'
const LICHESS = 'https://lichess.org'

const carlsen = { name: 'Carlsen, Magnus', fideId: 1503014, fed: 'NOR' }
const suleymanli = { name: 'Suleymanli, Aydin', fideId: 13413937, fed: 'AZE' }
const xiao = { name: 'Xiao, Tong(Qd)', fideId: 8618488, fed: 'CHN' }
const pragg = { name: 'Praggnanandhaa R', fideId: 25059530, fed: 'IND' }
const players: ChessPlayer[] = [carlsen, suleymanli, xiao, pragg]

const topTour: ChessTour = {
  id: 'wUgQa6Qd',
  name: 'FIDE World Rapid & Blitz Championships 2026 | Rapid | Open | Boards 1-30',
  url: 'https://lichess.org/broadcast/top',
  tier: 5,
  info: { tc: '15 min + 10 sec / move' },
}
const otherTour: ChessTour = {
  ...topTour,
  id: 'TJVFnFcL',
  name: 'FIDE World Rapid & Blitz Championships 2026 | Rapid | Open | Boards 31+',
}

const makeRound = () => ({
  id: crypto.randomUUID(),
  name: 'Round 5',
  url: 'https://lichess.org/broadcast/round-5',
  startsAt: Date.now() + HOUR,
})

const span = (name: string) => `<span class="view_item1" game=0>${name}</span>`
const row = (board: number, white: string, black: string, result = '') => [
  String(73580 + board),
  String(board),
  span(white),
  result,
  span(black),
  '0',
]
const topBoard = row(1, 'Carlsen Magnus *)', 'Suleymanli Aydin')
const lowBoard = row(31, 'Praggnanandhaa R', 'Xiao Tong(Qd)')

/** ICS breaks long lines */
const unfold = (ics: string) => ics.replace(/\r\n /g, '')

const originalFetch = globalThis.fetch
let respond: (url: string) => Response | undefined
let requested: string[]

isolateChessHistory()

beforeEach(async () => {
  resetState()
  resetFideState()
  await invalidate(`chess-${FEED}`)
  // Other test files use the same tournament with other players
  await invalidate(`chess-${LICHESS}/broadcast/${topTour.id}/players`)
  await invalidate(`chess-${LICHESS}/api/broadcast?nb=100`)
  requested = []
  globalThis.fetch = (async (url: string) => {
    requested.push(url)
    return respond(url) ?? new Response('missing', { status: 404 })
  }) as unknown as typeof fetch
})
afterEach(() => {
  globalThis.fetch = originalFetch
  resetState()
  resetFideState()
})

const respondWith = (...data: string[][]) => {
  respond = () => Response.json({ data })
}
const getNames = (pairings?: ChessPairings) =>
  pairings?.games.map(game => game.players.map(player => player.name))

describe('reading pairings from FIDE', () => {
  test('matches names to the players from Lichess', async () => {
    respondWith(topBoard)
    const round = makeRound()

    expect(await fetchFidePairings(topTour, round, players)).toEqual({
      games: [
        {
          id: `fide-${round.id}-1`,
          url: round.url,
          players: [carlsen, suleymanli],
        },
      ],
      isComplete: true,
    })
  })

  test('gives each board section its own games', async () => {
    respondWith(topBoard, lowBoard)
    const round = makeRound()

    const top = await fetchFidePairings(topTour, round, players)
    const other = await fetchFidePairings(otherTour, round, players)

    expect(getNames(top)).toEqual([[carlsen.name, suleymanli.name]])
    expect(getNames(other)).toEqual([[pragg.name, xiao.name]])
    expect(requested).toEqual([FEED])
  })

  test('ignores accents and spelling of the separators', async () => {
    respondWith(row(1, 'Vachier Lagrave Maxime', 'Muller Jose'))
    const accented = [
      { name: 'Vachier-Lagrave, Maxime', fideId: 1 },
      { name: 'Müller, José', fideId: 2 },
    ]

    const pairings = await fetchFidePairings(topTour, makeRound(), accented)
    expect(pairings?.isComplete).toBe(true)
  })

  test('does not guess unknown or ambiguous names', async () => {
    respondWith(topBoard, row(2, 'Praggnanandhaa R', 'New Player'))
    const namesakes = [...players, { name: 'Magnus Carlsen', fideId: 99 }]

    const pairings = await fetchFidePairings(topTour, makeRound(), namesakes)
    expect(pairings?.isComplete).toBe(false)
    expect(pairings?.games.map(game => game.players)).toEqual([
      [{ name: 'Carlsen Magnus' }, suleymanli],
      [pragg, { name: 'New Player' }],
    ])
  })

  test('ignores a feed that still holds an earlier championship', async () => {
    respondWith(
      row(1, 'Carlsen Magnus *)', 'Suleymanli Aydin', '1 - 0'),
      row(2, 'Praggnanandhaa R', 'Xiao Tong(Qd)', '½ - ½')
    )
    expect(
      await fetchFidePairings(topTour, makeRound(), players)
    ).toBeUndefined()
  })

  test('accepts a round where the first games are done', async () => {
    respondWith(
      row(1, 'Carlsen Magnus *)', 'Suleymanli Aydin', '*'),
      row(2, 'Praggnanandhaa R', 'Xiao Tong(Qd)', '1/2-1/2')
    )
    const pairings = await fetchFidePairings(topTour, makeRound(), players)
    expect(pairings?.games).toHaveLength(2)
  })

  test('has nothing before FIDE publishes the round', async () => {
    respond = () => Response.json({ iTotalRecords: 0, aaData: [] })
    expect(
      await fetchFidePairings(topTour, makeRound(), players)
    ).toBeUndefined()
  })

  test('only asks for rounds that FIDE covers', async () => {
    respondWith(topBoard)
    const round = makeRound()
    const skipped = await Promise.all([
      fetchFidePairings({ ...topTour, id: 'other' }, round, players),
      fetchFidePairings(topTour, { ...round, name: 'Finals' }, players),
      fetchFidePairings(topTour, { ...round, finishedAt: 1 }, players),
    ])

    expect(skipped).toEqual([undefined, undefined, undefined])
    expect(requested).toEqual([])
  })

  describe.each([
    ['an error', () => new Response('', { status: 500 })],
    ['a page that is not JSON', () => new Response('<html>Maintenance</html>')],
    [
      'a lost connection',
      () => {
        throw new Error('offline')
      },
    ],
  ])('after %s', (_, fail) => {
    test('waits before asking again', async () => {
      respond = fail
      // Rounds that were never read have no earlier content
      for (const name of ['Round 98', 'Round 99']) {
        const round = { ...makeRound(), name }
        expect(await fetchFidePairings(topTour, round, players)).toBeUndefined()
      }
      expect(requested).toHaveLength(1)
    })

    test('keeps the pairings it already had', async () => {
      respondWith(topBoard, lowBoard)
      const round = makeRound()
      const before = await fetchFidePairings(topTour, round, players)

      respond = fail
      await invalidate(`chess-${FEED}`)
      const readBoth = async () => [
        await fetchFidePairings(topTour, round, players),
        await fetchFidePairings(otherTour, round, players),
      ]
      for (const [top, other] of [await readBoth(), await readBoth()]) {
        expect(top).toEqual(before)
        expect(getNames(other)).toEqual([[pragg.name, xiao.name]])
      }
      expect(requested).toHaveLength(2)
    })
  })
})

describe('FIDE pairings in the calendar', () => {
  let games: unknown[]
  let fide: () => Response
  let round: ReturnType<typeof makeRound>
  let rounds: Array<typeof round>

  beforeEach(() => {
    games = []
    fide = () => Response.json({ data: [topBoard] })
    round = makeRound()
    rounds = [round]
    respond = url => {
      if (url === FEED) return fide()
      if (url.includes('?nb=')) {
        return Response.json({ tour: topTour, rounds })
      }
      if (url.endsWith('/players')) return Response.json(players)
      if (url.includes('/-/-/')) return Response.json({ games })
      return undefined
    }
  })

  const getCalendar = async (query: string) => {
    const path = `/api/chess/calendar.ics?${query}`
    const route = chessIntegration.routes.find(r => path.startsWith(r.path))
    if (!route) throw new Error('Route not found')
    const response = await route.handler(new Request(`http://localhost${path}`))
    expect(response.status).toBe(200)
    return unfold(await response.text())
  }

  test('fills in the opponent until Lichess has the game', async () => {
    const early = await getCalendar('players=1503014&showGames=true')
    expect(early).toContain('SUMMARY:♟️ Carlsen – Suleymanli')
    expect(early).not.toContain('Pairings not published')

    games = [{ id: 'li1', players: [carlsen, suleymanli], status: '1-0' }]
    await invalidate(`chess-${LICHESS}/api/broadcast/-/-/${round.id}`)
    requested = []
    const published = await getCalendar('players=1503014&showGames=true')
    expect(published).toContain('SUMMARY:✅ Carlsen 1-0 Suleymanli')
    expect(published.match(/BEGIN:VEVENT/g)).toHaveLength(1)
    expect(requested).not.toContain(FEED)
  })

  test('replaces a copy of the previous round', async () => {
    const copied = [
      { id: 'a', players: [carlsen, xiao], status: '*' },
      { id: 'b', players: [pragg, suleymanli], status: '*' },
    ]
    const previous = {
      ...makeRound(),
      name: 'Round 4',
      startsAt: round.startsAt - 2 * HOUR,
    }
    rounds.unshift(previous)
    games = copied

    const calendar = await getCalendar('players=1503014&showGames=true')
    expect(calendar.match(/SUMMARY:.*/g)).toEqual([
      'SUMMARY:♟️ Carlsen – Xiao',
      'SUMMARY:♟️ Carlsen – Suleymanli',
    ])
  })

  test('drops a second copy that FIDE cannot replace yet', async () => {
    games = [
      { id: 'a', players: [carlsen, xiao], status: '*' },
      { id: 'b', players: [pragg, suleymanli], status: '*' },
    ]
    const at = (name: string, hours: number) => ({
      ...makeRound(),
      name,
      startsAt: round.startsAt + hours * HOUR,
    })
    // Round 96 was never read, and FIDE answers only for round 5
    rounds = [at('Round 4', -2), round, at('Round 96', 2)]

    const calendar = await getCalendar('players=1503014&showGames=true')
    expect(calendar.match(/SUMMARY:.*/g)).toEqual([
      'SUMMARY:♟️ Carlsen – Xiao',
      'SUMMARY:♟️ Carlsen – Suleymanli',
      expect.stringContaining('Round 96'),
    ])
  })

  test('leaves copies alone when FIDE does not cover the event', async () => {
    const first = makeRound()
    const second = { ...makeRound(), startsAt: first.startsAt + HOUR }
    const makeCopy = (): ChessPairings => ({
      games: [
        { id: 'a', url: '', players: [carlsen, xiao] },
        { id: 'b', url: '', players: [pragg, suleymanli] },
      ],
      isComplete: true,
    })
    const tournament = {
      tour: { ...topTour, id: 'other' },
      rounds: [first, second],
      players,
      pairings: new Map([
        [first.id, makeCopy()],
        [second.id, makeCopy()],
      ]),
    }

    expect(await addFidePairings(tournament)).toEqual(tournament)
  })

  test('filters by the nationality from Lichess', async () => {
    expect(await getCalendar('nationalities=NOR')).toContain('Suleymanli')
    expect(await getCalendar('nationalities=USA')).not.toContain('VEVENT')
  })

  test('shows the expected players when FIDE fails', async () => {
    fide = () => new Response('', { status: 500 })
    // Not read before, so there is no earlier content to fall back on
    round.name = 'Round 9'
    const calendar = await getCalendar('players=1503014&showGames=true')
    expect(calendar).toContain('Pairings not published')
  })

  test('keeps the round for a player whose name did not match', async () => {
    respondWith(topBoard, row(2, 'Pragg', 'Xiao Tong(Qd)'))
    const pairings = await fetchFidePairings(topTour, round, players)
    if (!pairings) throw new Error('No pairings')

    const params: ChessParams = { showGames: true, players: ['25059530'] }
    const events = tournamentsToEvents(
      [
        {
          tour: topTour,
          rounds: [round],
          players,
          pairings: new Map([[round.id, pairings]]),
        },
      ],
      params
    )
    const ics = unfold(
      generateIcsCalendar({
        version: { value: '2.0' },
        prodId: { value: 'x' },
        events,
      })
    )
    expect(ics).toContain(`UID:lichess-round-${round.id}`)
    expect(ics).toContain('Expected players')
  })
})
