import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { fetchPairings, resetState } from '../src/integrations/chess/api.ts'
import { tournamentsToEvents } from '../src/integrations/chess/events.ts'
import { detectStart } from '../src/integrations/chess/start-times.ts'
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

describe('detecting the real start of a round', () => {
  const planned = makeRound('Round 3', at('13:45:00'))

  test('counts back from the clocks of games in progress', () => {
    const start = detectStart(
      makeTour(),
      planned,
      [liveBoard, finishedBoard],
      at('14:23:06')
    )
    expect(start).toBe(at('14:15:37'))
  })

  test('ignores a single board with wrong clocks', () => {
    const broken = {
      ...liveBoard,
      players: liveBoard.players?.map(p => ({ ...p, clock: 0 })),
    }
    expect(
      detectStart(
        makeTour(),
        planned,
        [broken, liveBoard, liveBoard],
        at('14:23:06')
      )
    ).toBe(at('14:15:37'))
  })

  test('counts back the longest game from the end of a finished round', () => {
    const quickGame = {
      ...finishedBoard,
      players: finishedBoard.players?.map(p => ({ ...p, clock: 80000 })),
    }
    const round = makeRound('Round 2', at('12:25:00'), at('13:16:24'))

    // 72 moves: 2 × 15 min + 72 × 10 sec - 118 sec left on the clocks
    expect(
      detectStart(makeTour(), round, [quickGame, finishedBoard], at('14:00:00'))
    ).toBe(at('12:36:22'))
  })

  test('returns nothing without usable clocks', () => {
    const noClock = { ...liveBoard, players: [{ name: 'A' }, { name: 'B' }] }
    const notStarted = {
      ...liveBoard,
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    }
    const now = at('14:23:06')

    expect(detectStart(makeTour(), planned, [], now)).toBeUndefined()
    expect(detectStart(makeTour(), planned, [noClock], now)).toBeUndefined()
    expect(detectStart(makeTour(), planned, [notStarted], now)).toBeUndefined()
    expect(
      detectStart(makeTour(undefined), planned, [{ id: 'x' }], now)
    ).toBeUndefined()
  })

  test('leaves classical events alone', () => {
    const tour = makeTour('90 min + 30 sec / move')
    expect(
      detectStart(tour, planned, [liveBoard], at('14:23:06'))
    ).toBeUndefined()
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

  beforeEach(() => {
    resetState()
    requests = 0
    globalThis.fetch = (async () => {
      requests++
      return Response.json({ games: [liveBoard] })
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
})
