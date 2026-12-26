import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { fetchPairings, resetState } from '../src/integrations/chess/api.ts'
import { tournamentsToEvents } from '../src/integrations/chess/events.ts'
import {
  detectFinishedStart,
  detectLiveStart,
} from '../src/integrations/chess/start-times.ts'
import { parseClock } from '../src/integrations/chess/time-control.ts'
import type {
  ChessBoard,
  ChessPairings,
  ChessRound,
  ChessTour,
  ChessTournament,
} from '../src/integrations/chess/types.ts'

const MINUTE = 60 * 1000
const at = (time: string) => Date.parse(`2026-12-26T${time}Z`)
const time = (date?: Date) => date?.toISOString().slice(11, 16)

const makeTour = (tc = '15 min + 10 sec / move'): ChessTour => ({
  id: 'rapid',
  name: 'World Rapid | Open',
  url: 'https://l.org/rapid',
  info: { tc, fideTC: 'standard' },
})

const makeRound = (
  name: string,
  startsAt: number,
  finishedAt?: number
): ChessRound => ({
  id: name,
  name,
  url: `https://l.org/${name}`,
  startsAt,
  finishedAt,
})

/** Carlsen – Pranesh, World Rapid 2026 round 3, as returned by Lichess */
const liveBoard: ChessBoard = {
  id: 'SSXbocXT',
  fen: 'r1b2rk1/1pp1qppp/p1n1p3/3p4/2PPn3/1Q3NP1/PP1NPPBP/R3K2R w KQ - 5 10',
  players: [
    { name: 'Carlsen, Magnus', fed: 'NOR', clock: 77200 },
    { name: 'Pranesh M', fed: 'IND', clock: 80100 },
  ],
  thinkTime: 42,
  status: '*',
}

const finishedBoard: ChessBoard = {
  id: 'zUNrIuf7',
  fen: '8/6k1/1p6/pP3p1p/4q1pP/2bQP3/2r2P2/3RK1R1 w - - 4 37',
  players: [
    { name: 'Maksimovic, Bojan', clock: 5300 },
    { name: 'Carlsen, Magnus', fed: 'NOR', clock: 6500 },
  ],
  status: '0-1',
}

const withClock = (board: ChessBoard, clock?: number, suffix = '') => ({
  ...board,
  players: board.players?.map(p => ({
    ...p,
    name: `${p.name}${suffix}`,
    clock,
  })),
})

describe('detecting the real start of a round', () => {
  const now = at('14:23:06')

  test('counts back from the clocks of games in progress', () => {
    const other = withClock(finishedBoard, 5000, ' Jr')
    expect(detectLiveStart(makeTour(), [liveBoard, other], now)).toEqual({
      startedAt: at('14:15:37'),
      boardCount: 1,
    })
  })

  test('ignores a single board with wrong clocks', () => {
    const rename = (suffix: string) => ({
      ...liveBoard,
      players: liveBoard.players?.map(p => ({ ...p, name: p.name + suffix })),
    })
    const boards = [withClock(liveBoard, 0), rename(' 2'), rename(' 3')]
    expect(detectLiveStart(makeTour(), boards, now)?.startedAt).toBe(
      at('14:15:37')
    )
  })

  test('counts back the longest game from the end of a finished round', () => {
    const quick = withClock(finishedBoard, 80000, ' Jr')
    const forfeit = { id: 'f', status: '1-0' }
    const round = makeRound('Round 2', at('12:25:00'), at('13:16:24'))

    // 72 moves: 2 × 15 min + 72 × 10 sec - 118 sec left on the clocks
    expect(
      detectFinishedStart(makeTour(), round, [quick, finishedBoard, forfeit])
    ).toBe(at('12:36:22'))

    // The game without clocks may have been the longest one
    const unknown = withClock(finishedBoard, undefined)
    expect(
      detectFinishedStart(makeTour(), round, [quick, unknown])
    ).toBeUndefined()
    expect(detectFinishedStart(makeTour(), round, [])).toBeUndefined()
  })

  test('returns nothing without usable clocks', () => {
    const notStarted = {
      ...liveBoard,
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    }
    const detect = (boards: ChessBoard[], tc?: string) =>
      detectLiveStart(makeTour(tc), boards, now)

    expect(detect([])).toBeUndefined()
    expect(detect([{ id: 'x' }])).toBeUndefined()
    expect(detect([withClock(liveBoard)])).toBeUndefined()
    expect(detect([notStarted])).toBeUndefined()
    // More time left than the time control allows
    expect(detect([liveBoard], '3 min + 2 sec')).toBeUndefined()
    expect(detect([liveBoard], 'Rapid 15+10, Blitz 3+2')).toBeUndefined()
  })

  test('does not mistake a later game of a match for the start', () => {
    const secondGame = { ...liveBoard, players: finishedBoard.players }
    expect(
      detectLiveStart(makeTour(), [finishedBoard, secondGame], now)
    ).toBeUndefined()
  })

  test('reads increments followed by other text', () => {
    const expected = { minutes: 15, increment: 10 }
    expect(parseClock('15+10 per move')).toEqual(expected)
    expect(parseClock('15 + 10 rapid')).toEqual(expected)
    expect(parseClock('Rapid 15+10 (Swiss)')).toEqual(expected)
    expect(parseClock('15+10, armageddon')).toEqual(expected)
    expect(parseClock('15+10, tiebreak 3+2')).toEqual(expected)
    expect(parseClock('15+10 / 3+2')).toEqual(expected)
    expect(parseClock('15+10; tie-breaks 5 min + 3 sec')).toEqual(expected)
    expect(parseClock('Tiebreak 15+10')).toEqual(expected)
    expect(parseClock('90 min + 30 min + 30 sec')).toEqual({
      minutes: 120,
      increment: 30,
    })
    expect(parseClock('90 min + 30 min')).toEqual({
      minutes: 120,
      increment: 0,
    })
  })

  test('leaves classical events alone', () => {
    const tour = makeTour('90 min + 30 sec / move')
    expect(detectLiveStart(tour, [liveBoard], now)).toBeUndefined()
  })
})

describe('late rounds in the calendar', () => {
  const pairings = (startedAt?: number): ChessPairings => ({
    games: [
      {
        id: 'g',
        url: 'https://l.org/g',
        players: [{ name: 'Carlsen, Magnus', fed: 'NOR' }, { name: 'B' }],
        status: '*',
      },
    ],
    isComplete: true,
    startedAt,
  })
  const rounds = [
    makeRound('Round 1', at('11:05:00'), at('12:15:25')),
    makeRound('Round 2', at('12:25:00'), at('14:01:38')),
    makeRound('Round 3', at('13:45:00')),
    makeRound('Round 4', at('15:05:00')),
    makeRound('Round 6', at('11:05:00') + 24 * 60 * MINUTE),
  ]
  const makeTournament = (
    round3Start?: number,
    tc?: string
  ): ChessTournament => ({
    tour: makeTour(tc),
    rounds,
    players: [{ name: 'Carlsen, Magnus', fed: 'NOR' }],
    pairings: new Map([
      ['Round 1', pairings(at('11:08:16'))],
      ['Round 2', pairings(at('12:36:23'))],
      ['Round 3', pairings(round3Start)],
    ]),
  })
  const starts = (tournament: ChessTournament) =>
    tournamentsToEvents([tournament], { groupBy: 'game' }).map(event =>
      time(event.start.date)
    )

  test('uses the real start and delays the rest of the session', () => {
    // Round 3 was planned for 13:45 and really started at 14:15
    expect(starts(makeTournament(at('14:15:38')))).toEqual([
      '11:05',
      '12:35',
      '14:15',
      '15:35',
      '11:05',
    ])
  })

  test('waits for the previous round before the start is known', () => {
    expect(starts(makeTournament())[2]).toBe('14:10')
  })

  test('ignores a previous round that ended implausibly late', () => {
    const startsAfter = (first: ChessRound, second: ChessRound) =>
      starts({
        ...makeTournament(),
        rounds: [first, second],
        pairings: new Map([
          [first.name, pairings()],
          [second.name, pairings()],
        ]),
      })
    const second = makeRound('B', at('11:00:00'), at('11:50:00'))

    // Marked as finished the next day, or after the second round had ended
    for (const end of [at('09:00:00') + 24 * 60 * MINUTE, at('13:00:00')]) {
      expect(startsAfter(makeRound('A', at('10:00:00'), end), second)).toEqual([
        '10:00',
        '11:00',
      ])
    }
    // Played in parallel
    expect(
      startsAfter(
        makeRound('A', at('12:00:00'), at('12:50:00')),
        makeRound('B', at('12:00:00'))
      )
    ).toEqual(['12:00', '12:00'])
  })

  test('mentions the delay and keeps the length of the game', () => {
    const event = tournamentsToEvents([makeTournament(at('14:15:38'))], {
      groupBy: 'game',
    })[2]

    expect(event?.description).toContain('Running about 30 min late')
    expect(time(event?.end?.date)).toBe('15:05')
  })

  test('ignores implausible starts and classical events', () => {
    const implausible = makeTournament(at('23:00:00'))
    expect(starts(implausible)[2]).toBe('14:10')

    const classical = makeTournament(at('14:15:38'), '90 min + 30 sec')
    expect(starts(classical)).toEqual([
      '11:05',
      '12:25',
      '13:45',
      '15:05',
      '11:05',
    ])
  })
})

describe('refreshing live rounds', () => {
  const originalFetch = globalThis.fetch
  const originalNow = Date.now
  let requests: number
  let boards: ChessBoard[]

  beforeEach(() => {
    resetState()
    requests = 0
    boards = [liveBoard]
    globalThis.fetch = (async () => {
      requests++
      return Response.json({ games: boards })
    }) as unknown as typeof fetch
  })
  afterEach(() => {
    globalThis.fetch = originalFetch
    Date.now = originalNow
  })

  test('measures cached clocks from when they were read', async () => {
    const now = Date.now()
    const round = { ...makeRound('Live', now), id: crypto.randomUUID() }
    const first = await fetchPairings(makeTour(), round)

    Date.now = () => originalNow() + 4 * MINUTE
    expect(await fetchPairings(makeTour(), round)).toEqual(first)
    expect(requests).toBe(1)

    Date.now = () => originalNow() + 6 * MINUTE
    await fetchPairings(makeTour(), round)
    expect(requests).toBe(2)
  })
  test('keeps the start and fetches the last results after the round', async () => {
    const now = Date.now()
    const live = { ...makeRound('Live', now), id: crypto.randomUUID() }
    const { startedAt } = await fetchPairings(makeTour(), live)
    expect(startedAt).toBeDefined()

    // All games are done, but Lichess has not closed the round yet
    Date.now = () => originalNow() + 6 * MINUTE
    boards = [{ ...liveBoard, status: '1-0' }]
    expect((await fetchPairings(makeTour(), live)).startedAt).toBe(startedAt)

    // Closed before the last result arrived
    const finished = { ...live, finishedAt: now + 7 * MINUTE }
    boards = [liveBoard]
    Date.now = () => originalNow() + 12 * MINUTE
    await fetchPairings(makeTour(), finished)
    boards = [{ ...liveBoard, status: '1-0' }]
    Date.now = () => originalNow() + 18 * MINUTE
    const { games } = await fetchPairings(makeTour(), finished)
    expect(games[0]?.status).toBe('1-0')
  })

  test('trusts the estimate based on the most games', async () => {
    const round = { ...makeRound('Live', Date.now()), id: crypto.randomUUID() }
    const wrongClock = withClock(liveBoard, 87000, ' Jr')
    const other = withClock(liveBoard, 77200, ' Sr')
    boards = [wrongClock, liveBoard, other]
    const { startedAt } = await fetchPairings(makeTour(), round)

    // Only the game with wrong clocks is left
    Date.now = () => originalNow() + 6 * MINUTE
    boards = [
      wrongClock,
      { ...liveBoard, status: '1-0' },
      { ...other, status: '0-1' },
    ]
    expect((await fetchPairings(makeTour(), round)).startedAt).toBe(startedAt)
    expect(requests).toBe(2)
  })

  test('pauses after a network error and uses the previous content', async () => {
    const rounds = ['A', 'B'].map(name => ({
      ...makeRound(name, Date.now()),
      id: crypto.randomUUID(),
    })) as [ChessRound, ChessRound]
    for (const round of rounds) await fetchPairings(makeTour(), round)

    requests = 0
    globalThis.fetch = (async () => {
      requests++
      // The connection is lost while reading the body
      return new Response(
        new ReadableStream({ start: c => c.error(new Error('lost')) })
      )
    }) as unknown as typeof fetch
    Date.now = () => originalNow() + 6 * MINUTE

    for (const round of rounds) {
      expect((await fetchPairings(makeTour(), round)).games).toHaveLength(1)
    }
    expect(requests).toBe(1)
  })
})
