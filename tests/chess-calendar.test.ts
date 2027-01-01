import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  spyOn,
  test,
} from 'bun:test'
import { isolateChessHistory } from './chess-history.ts'
import { withHistory } from '../src/integrations/chess/history.ts'
import { generateIcsCalendar } from 'ts-ics'
import {
  fetchPairings,
  isWorldRapidBlitz,
  resetState,
} from '../src/integrations/chess/api.ts'
import chessIntegration from '../src/integrations/chess/definition.ts'
import { tournamentsToEvents } from '../src/integrations/chess/events.ts'
import {
  estimateDuration,
  getTimeControls,
} from '../src/integrations/chess/time-control.ts'
import type {
  ChessGame,
  ChessParams,
  ChessPlayer,
  ChessTour,
  ChessTournament,
} from '../src/integrations/chess/types.ts'
import { invalidate } from '../src/server/cache.ts'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const START = Date.UTC(2026, 11, 26, 11, 5)

const carlsen: ChessPlayer = {
  name: 'Carlsen, Magnus',
  title: 'GM',
  rating: 2804,
  fideId: 1503014,
  fed: 'NOR',
}
const caruana: ChessPlayer = {
  name: 'Caruana, Fabiano',
  title: 'GM',
  rating: 2792,
  fideId: 2020009,
  fed: 'USA',
}
const yuffa: ChessPlayer = {
  name: 'Yuffa, Daniil',
  title: 'GM',
  rating: 2577,
  fideId: 24131423,
  fed: 'ESP',
}
const pragg: ChessPlayer = { name: 'Praggnanandhaa R', fideId: 1, fed: 'IND' }

const game1: ChessGame = {
  id: 'g1',
  url: 'https://l.org/r1/g1',
  players: [carlsen, yuffa],
  status: '*',
}
const game2: ChessGame = {
  id: 'g2',
  url: 'https://l.org/r1/g2',
  players: [pragg, caruana],
  status: '*',
}

function makeTour(
  tc?: string,
  name = 'FIDE World Rapid Championship | Open'
): ChessTour {
  return {
    id: 'tour1',
    name,
    url: 'https://lichess.org/broadcast/world-rapid/tour1',
    tier: 5,
    info: { tc, fideTC: 'standard', location: 'Istanbul, Türkiye' },
  }
}

type TournamentOverrides = Partial<ChessTournament> & {
  games?: Map<string, ChessGame[]>
}

function makeTournament({
  games = new Map([['r1', [game1, game2]]]),
  ...overrides
}: TournamentOverrides = {}): ChessTournament {
  return {
    tour: makeTour('15 min + 10 sec / move'),
    rounds: [
      { id: 'r1', name: 'Round 1', url: 'https://l.org/r1', startsAt: START },
      {
        id: 'r2',
        name: 'Round 2',
        url: 'https://l.org/r2',
        startsAt: START + 2 * HOUR,
      },
    ],
    players: [caruana, carlsen, pragg, yuffa],
    pairings: new Map(
      Array.from(games, ([id, games]) => [
        id,
        { games, isComplete: games.length > 0 },
      ])
    ),
    ...overrides,
  }
}

function eventsFor(
  params: Partial<ChessParams> = {},
  tournament = makeTournament()
) {
  return tournamentsToEvents([tournament], params)
}

describe('chess tournament selection', () => {
  const isIncluded = (name: string, tier = 5) =>
    isWorldRapidBlitz({ ...makeTour(undefined, name), tier })

  test.each([
    'FIDE World Rapid & Blitz Championships 2026 | Rapid | Open | Boards 1-30',
    'FIDE World Rapid & Blitz Championships 2026 | Rapid | Women',
    'FIDE World Rapid & Blitz Championships 2026 Blitz | Stage 2 | Open',
    'FIDE World Rapid & Blitz Championships 2024 | Blitz Women Knockout',
    "2023 FIDE Women's World Rapid Championship",
    '2022 FIDE World Blitz Championship | Boards 41+',
    'FIDE World Blitz Championship 2021 (Upper Boards)',
  ])('includes %s', name => {
    expect(isIncluded(name)).toBe(true)
  })

  test.each([
    'FIDE World Rapid and Blitz U7-U17 Chess Championships 2026 | Rapid | O17',
    'FIDE World Rapid & Blitz Team Championships 2025 | Blitz (Pool A)',
    'FIDE World Rapid Championship | G18',
    'FIDE World Chess Championship 2026',
    'FIDE Candidates 2026: Open',
    'FIDE World Cup 2025 | Finals',
    '54th Rilton Cup | Blitz',
    'German Bundesliga 2026/27 (Schachbundesliga)',
  ])('leaves out %s', name => {
    expect(isIncluded(name)).toBe(false)
  })

  test('leaves out unofficial copies in low tiers', () => {
    expect(isIncluded('FIDE World Rapid Championship 2026', 3)).toBe(false)
  })
})

describe('chess time controls', () => {
  test.each([
    ['3 min + 2 sec / move', 'blitz'],
    ['5+3', 'blitz'],
    ['10 min', 'blitz'],
    ['8 min + 4 sec', 'rapid'],
    ['15m+5s', 'rapid'],
    ['45 min + 10 sec / move', 'rapid'],
    ['30 min + 30 sec /move', 'classical'],
    ["90'/40 + 30' + 30\"", 'classical'],
    ['Classical: 2h/40 moves, 1h/20', 'classical'],
    ['2 hours for 40 moves + 30 sec', 'classical'],
    ['40 moves / 2 hours', 'classical'],
    ['1h30 + 30s', 'classical'],
    ['1h30m + 30s', 'classical'],
    ['1.5 hours + 30 sec', 'classical'],
    ['1½ hours + 30 sec', 'classical'],
    ['1:30h + 30s', 'classical'],
    ['1,5h', 'classical'],
    ['40/2h, 20/1h, G/30', 'classical'],
    ['1h', 'classical'],
    ['40 moves in 90 min f.b. 30 minutes with 30 seconds added', 'classical'],
  ])('classifies "%s" as %s despite the Lichess label', (tc, expected) => {
    expect(getTimeControls(makeTour(tc))).toEqual([expected as never])
  })

  test('keeps every category that the text states', () => {
    expect(
      getTimeControls(makeTour('25 min + 10 sec (Rapid), 5+3 (Blitz)'))
    ).toEqual(['rapid', 'blitz'])
  })

  test('falls back to the most specific name part, then the label', () => {
    expect(
      getTimeControls(makeTour(undefined, 'World Rapid & Blitz | Rapid | Open'))
    ).toEqual(['rapid'])
    expect(
      getTimeControls(makeTour(undefined, 'World Rapid & Blitz | Open'))
    ).toEqual(['rapid', 'blitz'])
    expect(getTimeControls(makeTour(undefined, 'City Open'))).toEqual([
      'classical',
    ])
  })

  test.each([
    ['3 min + 2 sec / move', 10, 15],
    ['5+3', 15, 20],
    ['15 min + 10 sec / move', 45, 65],
    ['1h30 + 30s', 180, 260],
    ['90 min / 40 moves + 30 min + 30 sec', 225, 325],
    ['40 moves in 90 min f.b. 30 minutes with 30 seconds added', 225, 325],
    ['Rapid', 45, 65],
    ['25 min + 10 sec (Rapid), 5+3 (Blitz)', 65, 90],
  ])('expects games of %s to take %i min and rounds %i', (tc, game, round) => {
    const tour = makeTour(tc)
    expect(estimateDuration(tour, 'game')).toBe(game * MINUTE)
    expect(estimateDuration(tour, 'round')).toBe(round * MINUTE)
  })

  test('expects tiebreaks to be fast', () => {
    const estimate = (tc: string) =>
      estimateDuration(makeTour(tc), 'round', { name: 'Finals | Tiebreaks' })
    expect(estimate('90 min + 30 sec')).toBe(65 * MINUTE)
    expect(estimate('3 min + 2 sec')).toBe(15 * MINUTE)
  })
})

describe('chess events per round', () => {
  test('creates one event per round with its games', () => {
    const events = eventsFor()

    expect(events).toHaveLength(2)
    expect(events[0]).toMatchObject({
      uid: { value: 'lichess-round-r1' },
      summary: { value: '♟️ FIDE World Rapid Championship | Open – Round 1' },
      location: { value: 'Istanbul, Türkiye' },
      url: { value: 'https://l.org/r1' },
      start: { date: new Date(START) },
      end: { date: new Date(START + 65 * MINUTE) },
    })
    expect(events[0]?.description?.value).toContain(
      'GM Carlsen, Magnus (NOR, 2804) – GM Yuffa, Daniil (ESP, 2577)'
    )
  })

  test('nationality and player filters add together', () => {
    const [norwegian] = eventsFor({ nationalities: ['nor'] })
    expect(norwegian?.description?.value).toContain('Carlsen')
    expect(norwegian?.description?.value).not.toContain('Caruana')

    const [both] = eventsFor({ nationalities: ['NOR'], players: ['2020009'] })
    expect(both?.description?.value).toContain('Carlsen')
    expect(both?.description?.value).toContain('Caruana')
  })

  test('time control narrows the result', () => {
    expect(eventsFor({ timeControls: ['rapid'] })).toHaveLength(2)
    expect(eventsFor({ timeControls: ['classical', 'blitz'] })).toEqual([])
  })

  test('lists expected players by rating until pairings are published', () => {
    const round2 = eventsFor({ nationalities: ['USA', 'NOR'] })[1]

    expect(round2?.description?.value).toContain(
      'Pairings not published. Expected players:\nGM Carlsen, Magnus (NOR, 2804)\nGM Caruana, Fabiano (USA, 2792)'
    )
  })

  test('skips rounds where the selected player is not paired', () => {
    const tournament = makeTournament({ games: new Map([['r1', [game2]]]) })
    const events = eventsFor({ players: ['1503014'] }, tournament)

    expect(events.map(event => event.uid.value)).toEqual(['lichess-round-r2'])
  })

  test('shows rounds until the contestants are published', () => {
    const unknown = makeTournament({ players: [], games: new Map() })
    const known = makeTournament({ players: [caruana], games: new Map() })

    for (const showGames of [false, true]) {
      const params = { showGames, nationalities: ['NOR'] }
      expect(eventsFor(params, unknown)).toHaveLength(2)
      expect(eventsFor(params, known)).toEqual([])
    }
  })

  test('skips rounds without a start time', () => {
    const tournament = makeTournament({
      rounds: [{ id: 'r3', name: 'Final', url: 'https://l.org/r3' }],
    })
    expect(eventsFor({}, tournament)).toEqual([])
  })

  test('never ends after the next round starts', () => {
    const tournament = makeTournament({ tour: makeTour('90 min + 30 sec') })
    const [first, second] = eventsFor({}, tournament)
    const [game] = eventsFor({ showGames: true }, tournament)

    expect(first?.end).toEqual({ date: new Date(START + 2 * HOUR) })
    expect(game?.end).toEqual({ date: new Date(START + 2 * HOUR) })
    expect(second?.end).toEqual({
      date: new Date(START + 2 * HOUR + 260 * MINUTE),
    })
  })

  test('marks finished rounds and shows results', () => {
    const tournament = makeTournament({
      rounds: [
        {
          id: 'r1',
          name: 'Round 1',
          url: 'https://l.org/r1',
          startsAt: START,
          finishedAt: START + HOUR,
        },
      ],
      games: new Map([['r1', [{ ...game1, status: '½-½' }]]]),
    })
    const [event] = eventsFor({}, tournament)

    expect(event?.summary?.value).toStartWith('✅')
    expect(event?.description?.value).toContain('(NOR, 2804) ½-½ GM Yuffa')
  })

  test('shortens long game lists', () => {
    const games = Array.from({ length: 25 }, (_, i) => ({
      ...game1,
      id: `g${i}`,
    }))
    const tournament = makeTournament({ games: new Map([['r1', games]]) })

    expect(eventsFor({}, tournament)[0]?.description?.value).toEndWith(
      '… and 5 more'
    )
  })
})

describe('length of finished chess events', () => {
  const finish = (
    finishedAfter: number | undefined,
    durations: Array<number | undefined>
  ) =>
    makeTournament({
      rounds: [
        {
          id: 'r1',
          name: 'Round 1',
          url: 'https://l.org/r1',
          startsAt: START,
          finishedAt: finishedAfter && START + finishedAfter * MINUTE,
        },
      ],
      players: [],
      games: new Map([
        [
          'r1',
          durations.map((minutes, i) => ({
            id: `g${i}`,
            url: '',
            players: [{ name: `White ${i}` }, { name: `Black ${i}` }],
            status: '1-0',
            duration: minutes && minutes * MINUTE,
          })),
        ],
      ]),
    })
  const lengths = (tournament: ChessTournament, showGames = false) =>
    eventsFor({ showGames }, tournament).map(
      ({ start, end }) =>
        ((end?.date.getTime() ?? 0) - start.date.getTime()) / MINUTE
    )

  test('each game lasts as long as it was played', () => {
    expect(lengths(finish(82, [12, 58]), true)).toEqual([12, 58])
    // The round is still in progress
    expect(lengths(finish(undefined, [12, undefined]), true)).toEqual([12, 45])
  })

  test('the round lasts as long as its longest game', () => {
    expect(lengths(finish(82, [12, 58]))).toEqual([58])
    // Lichess closed the round a day late
    expect(lengths(finish(24 * 60, [12, 58]))).toEqual([58])
  })

  test('a round is over when all results are in, before Lichess closes it', () => {
    const finished = finish(undefined, [12, 58])
    expect(lengths(finished)).toEqual([58])
    expect(eventsFor({}, finished)[0]?.summary?.value).toStartWith('✅')

    const [pairings] = finished.pairings.values()
    pairings?.games.push({ ...game1, status: '*' })
    expect(lengths(finished)).toEqual([65])
    expect(eventsFor({}, finished)[0]?.summary?.value).toStartWith('♟️')
  })

  test('adds up the games of a match, but not a duplicated game', () => {
    const repeat = (durations: number[], pairCount: number) => {
      const tournament = finish(130, durations)
      for (const { games } of tournament.pairings.values()) {
        games.forEach((game, i) => {
          game.players = [{ name: `A${i % pairCount}` }, { name: 'B' }]
          if (i >= pairCount) game.players.reverse()
        })
      }
      return lengths(tournament)
    }
    expect(repeat([40, 30, 50, 20], 2)).toEqual([90])
    expect(repeat([40, 30, 20, 40], 3)).toEqual([40])
  })

  test('uses the end of the round when most games lack clocks', () => {
    expect(lengths(finish(82, [12, undefined, undefined]))).toEqual([82])
    // Closed too late to tell anything
    expect(lengths(finish(300, [undefined]))).toEqual([65])
  })

  test('nothing lasts longer than its round', () => {
    expect(lengths(finish(40, [undefined, 50]), true)).toEqual([40, 40])
    expect(lengths(finish(40, [50]))).toEqual([40])
  })
})

describe('chess partial pairings', () => {
  const tournament = makeTournament({
    pairings: new Map([['r1', { games: [game2], isComplete: false }]]),
  })

  test.each([false, true])(
    'keeps the round until a selected game is announced (showGames: %p)',
    showGames => {
      const events = eventsFor({ showGames, players: ['1503014'] }, tournament)

      expect(events[0]?.uid.value).toBe('lichess-round-r1')
      expect(events[0]?.description?.value).toContain(
        'Expected players:\nGM Carlsen'
      )
    }
  )

  test('replaces the round once any selected game is announced', () => {
    const events = eventsFor(
      { showGames: true, players: ['1503014', '2020009'] },
      tournament
    )

    expect(events.map(event => event.uid.value)).toEqual([
      'lichess-game-g2',
      'lichess-round-r2',
    ])
  })
})

test('omits the pairing notice when all selected players are paired', () => {
  const tournament = makeTournament({
    pairings: new Map([['r1', { games: [game1], isComplete: false }]]),
  })
  const [event] = eventsFor({ players: ['1503014'] }, tournament)

  expect(event?.description?.value).toContain('GM Yuffa')
  expect(event?.description?.value).not.toContain('Pairings not published')
})

describe('chess placeholder pairings', () => {
  const getUids = (nextGames: ChessGame[], nextStatus = '*') =>
    eventsFor(
      { showGames: true },
      makeTournament({
        games: new Map([
          ['r1', [game1, game2]],
          [
            'r2',
            nextGames.map(game => ({
              ...game,
              id: `${game.id}-next`,
              status: nextStatus,
            })),
          ],
        ]),
      })
    ).map(event => event.uid.value)

  test('ignores a copy of the previous round', () => {
    expect(getUids([game2, game1])).toEqual([
      'lichess-game-g1',
      'lichess-game-g2',
      'lichess-round-r2',
    ])
  })

  test('keeps new pairings, swapped colours, single games and results', () => {
    const swapped = { ...game1, players: game1.players.toReversed() }

    expect(getUids([swapped, game2])).toContain('lichess-game-g1-next')
    expect(getUids([game1])).toContain('lichess-game-g1-next')
    expect(getUids([game1, game2], '1-0')).toContain('lichess-game-g1-next')
  })
})

describe('chess events per game', () => {
  test('creates one event per matching game', () => {
    const events = eventsFor({ showGames: true, nationalities: ['NOR', 'USA'] })

    expect(events.map(event => event.uid.value)).toEqual([
      'lichess-game-g1',
      'lichess-game-g2',
      'lichess-round-r2',
    ])
    expect(events[0]).toMatchObject({
      summary: { value: '♟️ Carlsen – Yuffa' },
      url: { value: 'https://l.org/r1/g1' },
    })
    expect(events[0]?.description?.value).toContain(
      'FIDE World Rapid Championship | Open\nRound 1'
    )
    expect(events[1]?.summary?.value).toBe('♟️ Praggnanandhaa R – Caruana')
  })

  test('excludes other games in the round', () => {
    const events = eventsFor({ showGames: true, players: ['1503014'] })

    expect(events.map(event => event.uid.value)).toEqual([
      'lichess-game-g1',
      'lichess-round-r2',
    ])
  })

  test('shows the result of a finished game', () => {
    const tournament = makeTournament({
      games: new Map([['r1', [{ ...game1, status: '1-0' }]]]),
    })

    expect(eventsFor({ showGames: true }, tournament)[0]?.summary?.value).toBe(
      '✅ Carlsen 1-0 Yuffa'
    )
  })

  test('generates valid ICS output', () => {
    const ics = generateIcsCalendar({
      version: { value: '2.0' },
      prodId: { value: '-//Livecal//Chess//EN' },
      names: [{ value: 'Chess' }],
      events: eventsFor({ showGames: true, players: ['1503014'] }),
    })

    expect(ics).toContain('UID:lichess-game-g1')
    expect(ics).toContain('SUMMARY:♟️ Carlsen – Yuffa')
    expect(ics).toContain('DTSTART:20261226T110500Z')
    expect(ics).toContain('DTEND:20261226T115000Z')
  })
})

describe('chess board sections', () => {
  const makeSection = (id: string, boards: string, games: ChessGame[]) =>
    makeTournament({
      tour: {
        ...makeTour(
          '15 min + 10 sec',
          `FIDE World Rapid Championship | Open | ${boards}`
        ),
        id,
      },
      rounds: [
        {
          id: `${id}1`,
          name: 'Round 1',
          url: `https://l.org/${id}1`,
          startsAt: START,
        },
        {
          id: `${id}2`,
          name: 'Round 2',
          url: `https://l.org/${id}2`,
          startsAt: START + HOUR,
        },
      ],
      games: new Map([[`${id}1`, games]]),
    })
  const top = makeSection('b', 'Boards 1-30', [game1])
  const rest = makeSection('a', 'Boards 31+', [game2])

  test('shows each round once with games and players from all sections', () => {
    const events = tournamentsToEvents([top, rest], {
      players: ['1503014'],
    })

    expect(events.map(event => event.summary?.value)).toEqual([
      '♟️ FIDE World Rapid Championship | Open – Round 1',
      '♟️ FIDE World Rapid Championship | Open – Round 2',
    ])
    expect(events[0]?.description?.value).toContain('GM Yuffa')
    expect(events[1]?.description?.value?.match(/Carlsen/g)).toHaveLength(1)
  })

  test('keeps UIDs stable and links each game to its own section', () => {
    const uids = [
      [top, rest],
      [rest, top],
    ].map(sections => tournamentsToEvents(sections, {}).map(e => e.uid.value))
    expect(uids[0]).toEqual(uids[1] as string[])

    const games = tournamentsToEvents([top, rest], { showGames: true })
    expect(games.find(e => e.uid.value === 'lichess-game-g1')?.url?.value).toBe(
      'https://l.org/r1/g1'
    )
  })

  test('keeps rounds that exist in one section only', () => {
    const extra = {
      ...rest,
      rounds: [
        ...rest.rounds,
        {
          id: 'x',
          name: 'Playoff',
          url: 'https://l.org/x',
          startsAt: START + 5 * HOUR,
        },
      ],
    }
    expect(tournamentsToEvents([top, extra], {})).toHaveLength(3)
    expect(tournamentsToEvents([extra, top], {})).toHaveLength(3)
  })

  test('lists players of an unpublished section in the round', () => {
    const unpublished = makeSection('b', 'Boards 1-30', [])
    const events = tournamentsToEvents([unpublished, rest], {
      players: ['1503014', '2020009'],
    })
    const round1 = events.find(e => e.uid.value === 'lichess-round-a1')

    expect(round1?.description?.value).toContain(
      'Expected players:\nGM Carlsen'
    )
    expect(
      round1?.description?.value?.split('Expected players')[1]
    ).not.toContain('Caruana')
  })

  test('merges a round that the first section lacks', () => {
    const [round1] = rest.rounds
    const first = { ...rest, rounds: [round1!] }
    const events = tournamentsToEvents(
      [first, top, makeSection('c', 'Boards 61+', [])],
      { players: ['1503014'] }
    )

    expect(events.map(event => event.uid.value)).toEqual([
      'lichess-round-a1',
      'lichess-round-b2',
    ])
  })

  test('keeps expected players when another section lacks the round', () => {
    const lower = { ...rest, rounds: rest.rounds.slice(1) }
    const upper = makeSection('b', 'Boards 1-30', [game2])
    const events = tournamentsToEvents([lower, upper], {
      players: ['1503014'],
    })

    expect(events.map(event => event.uid.value)).toContain('lichess-round-b1')
  })

  test('uses a known start time and keeps distant rounds apart', () => {
    const untimed = {
      ...rest,
      rounds: rest.rounds.map(r => ({ ...r, startsAt: undefined })),
    }
    const [event] = tournamentsToEvents([untimed, top], {})
    expect(event?.start).toEqual({ date: new Date(START) })

    const nextDay = {
      ...rest,
      rounds: rest.rounds.map(r => ({
        ...r,
        startsAt: (r.startsAt ?? 0) + 24 * HOUR,
      })),
    }
    expect(tournamentsToEvents([top, nextDay], {})).toHaveLength(4)
  })

  test('merges rounds whose start times differ slightly', () => {
    const delayed = {
      ...rest,
      rounds: rest.rounds.map(r => ({ ...r, startsAt: (r.startsAt ?? 0) + 1 })),
    }
    expect(tournamentsToEvents([top, delayed], {})).toHaveLength(2)
  })

  test('does not merge different tournaments', () => {
    const women = makeSection('c', 'Women', [])
    expect(tournamentsToEvents([top, women], {})).toHaveLength(4)
  })
})

describe('chess games from Lichess', () => {
  const originalFetch = globalThis.fetch
  const respondWith = (games: unknown[]) => {
    globalThis.fetch = (async () =>
      Response.json({ games })) as unknown as typeof fetch
  }
  const makeRound = (finishedAt?: number) => {
    const id = crypto.randomUUID()
    return { id, name: 'Round 1', url: `https://l.org/${id}`, finishedAt }
  }
  const expire = (id: string) =>
    invalidate(`chess-https://lichess.org/api/broadcast/-/-/${id}`)

  beforeEach(resetState)
  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  test('tolerates boards with unknown players', async () => {
    respondWith([
      { id: 'a' },
      { id: 'b', players: [{ name: 'Carlsen, Magnus' }, { name: null }] },
    ])
    const round = makeRound()

    expect(await fetchPairings(makeTour(), round)).toEqual({
      games: [
        {
          id: 'b',
          url: `${round.url}/b`,
          players: [{ name: 'Carlsen, Magnus' }, { name: 'TBD' }],
          status: undefined,
        },
      ],
      isComplete: false,
    })
  })

  test('remembers finished rounds only once they have results', async () => {
    const round = makeRound(START)
    respondWith([])
    expect((await fetchPairings(makeTour(), round)).games).toEqual([])

    await expire(round.id)
    respondWith([{ id: game1.id, players: game1.players }])
    expect(
      (await fetchPairings(makeTour(), round)).games[0]?.status
    ).toBeUndefined()

    await expire(round.id)
    respondWith([{ ...game1, status: '1-0' }])
    expect((await fetchPairings(makeTour(), round)).games[0]?.status).toBe(
      '1-0'
    )

    await expire(round.id)
    respondWith([])
    expect((await fetchPairings(makeTour(), round)).games[0]?.status).toBe(
      '1-0'
    )
  })
})

describe('chess endpoints', () => {
  isolateChessHistory()

  test('expires history 90 days after the last scheduled round', () => {
    const tournament = makeTournament()
    withHistory([tournament], [tournament.tour.id], new Map(), START)
    const limit = START + 2 * HOUR + 90 * 24 * HOUR
    expect(withHistory([], [], new Map(), limit)).toHaveLength(1)
    expect(withHistory([], [], new Map(), limit + 1)).toHaveLength(0)
  })

  const originalFetch = globalThis.fetch
  let requested: string[]
  let active: number
  let maxActive: number
  let responses: Record<string, () => Response>

  const call = (path: string) => {
    const url = new URL(path, 'http://localhost')
    const route = chessIntegration.routes.find(r => r.path === url.pathname)
    if (!route) throw new Error(`Route not found: ${path}`)
    return Promise.resolve(route.handler(new Request(url.href)))
  }

  beforeEach(async () => {
    resetState()
    await invalidate(
      'chess-https://lichess.org/api/broadcast?nb=100' as `${string}-${string}`
    )
    requested = []
    active = 0
    maxActive = 0

    // Unique IDs keep the disk cache from leaking between tests
    const id = crypto.randomUUID()
    const startsAt = Date.now() + HOUR
    const tournaments = [
      {
        tour: { ...makeTour('3 min + 2 sec'), id: `t-${id}` },
        rounds: [
          { id: `r1-${id}`, name: 'Round 1', url: 'https://l.org/1', startsAt },
          {
            id: `r2-${id}`,
            name: 'Round 2',
            url: 'https://l.org/2',
            startsAt: startsAt + 48 * HOUR,
          },
        ],
      },
      { tour: { ...makeTour('90 min'), id: `low-${id}`, tier: 3 }, rounds: [] },
      { tour: { ...makeTour('3+2', 'Rilton Cup'), id: `o-${id}` }, rounds: [] },
    ]
    responses = {
      '/api/broadcast?nb=100': () =>
        new Response(`${tournaments.map(t => JSON.stringify(t)).join('\n')}\n`),
      [`/broadcast/t-${id}/players`]: () => Response.json([carlsen, yuffa]),
      [`/api/broadcast/-/-/r1-${id}`]: () => Response.json({ games: [game1] }),
    }

    globalThis.fetch = (async (input: string) => {
      const path = input.replace('https://lichess.org', '')
      requested.push(path)
      maxActive = Math.max(maxActive, ++active)
      await Bun.sleep(5)
      active--
      return responses[path]?.() ?? new Response('missing', { status: 404 })
    }) as unknown as typeof fetch
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    resetState()
  })

  test('requests only the championship and nearby pairings, one at a time', async () => {
    const calls = await Promise.all([
      call('/api/chess/calendar.ics?players=1503014&showGames=true'),
      call('/api/chess/calendar.ics?players=1503014'),
    ])

    const [perGame, perRound] = await Promise.all(calls.map(r => r.text()))
    expect(perGame).toContain('SUMMARY:♟️ Carlsen – Yuffa')
    expect(perRound).toContain(
      'SUMMARY:♟️ FIDE World Rapid Championship | Open – Round 1'
    )
    expect(requested.toSorted()).toEqual(Object.keys(responses).toSorted())
    expect(maxActive).toBe(1)
  })

  test('keeps past rounds and games after delisting, with the original filters and IDs', async () => {
    const list = '/api/broadcast?nb=100'
    const startsAt = Date.now() - 48 * HOUR
    const round = {
      id: 'past',
      name: 'Final',
      url: 'https://l.org/past',
      startsAt,
      finishedAt: startsAt + HOUR,
    }
    const tour = {
      ...makeTour(
        '3 min + 2 sec',
        'FIDE World Blitz Championship | Boards 31+'
      ),
      id: 'history',
    }
    const top = {
      ...tour,
      id: 'first',
      name: 'FIDE World Blitz Championship | Boards 1-30',
    }
    const future = {
      ...round,
      id: 'future',
      startsAt: Date.now() + 48 * HOUR,
      finishedAt: undefined,
    }
    responses[list] = () =>
      new Response(
        [
          JSON.stringify({ tour, rounds: [round, future] }),
          JSON.stringify({
            tour: top,
            rounds: [{ ...round, id: 'top', startsAt: undefined }],
          }),
        ].join('\n')
      )
    responses['/broadcast/first/players'] = () =>
      Response.json([pragg, caruana])
    responses['/broadcast/history/players'] = () =>
      Response.json([carlsen, yuffa])
    responses['/api/broadcast/-/-/past'] = () =>
      Response.json({ games: [{ ...game1, status: '1-0' }] })
    const calendar = async (query = '') =>
      (await call('/api/chess/calendar.ics?' + query)).text()
    expect(await calendar()).toContain('UID:lichess-round-top')
    expect(await calendar('nationalities=NOR')).toContain(
      'UID:lichess-round-past'
    )
    expect(
      (await calendar('nationalities=NOR')).match(/UID:lichess-round-past/g)
    ).toHaveLength(1)

    resetState()
    await invalidate('chess-https://lichess.org/api/broadcast?nb=100')
    responses[list] = () => new Response('')
    requested = []
    expect(await calendar()).toContain('UID:lichess-round-top')
    const rounds = await calendar('nationalities=NOR')
    expect(rounds).toContain('UID:lichess-round-past')
    expect(rounds).not.toContain('UID:lichess-round-future')
    const games = await calendar('players=1503014&showGames=true')
    expect(games).toContain('UID:lichess-game-g1')
    expect(games).toContain('SUMMARY:✅')
    expect(await calendar('players=9999')).not.toContain('BEGIN:VEVENT')
    expect(await calendar('timeControls=classical')).not.toContain(
      'BEGIN:VEVENT'
    )
    expect(requested.every(path => path === list)).toBe(true)
  })

  test('leaves out other tournaments saved by earlier versions', async () => {
    const saved = makeTournament({
      tour: { ...makeTour('3+2', '54th Rilton Cup | Blitz'), id: 'rilton' },
      rounds: [
        {
          id: 'rilton1',
          name: 'Round 1',
          url: 'https://l.org/rilton1',
          startsAt: Date.now() - HOUR,
        },
      ],
    })
    expect(withHistory([saved], [], new Map())).not.toHaveLength(0)

    const calendar = await (await call('/api/chess/calendar.ics')).text()
    expect(calendar).toContain('FIDE World Rapid Championship')
    expect(calendar).not.toContain('Rilton')
  })

  describe('recovering the championships of 2026', () => {
    const list = '/api/broadcast?nb=100'
    const missed = {
      wUgQa6Qd: 'FIDE World Rapid & Blitz Championships 2026 | Rapid | Open',
      TJVFnFcL: 'FIDE World Rapid & Blitz Championships 2026 | Rapid | B',
      ZgU5O7qM: 'FIDE World Rapid & Blitz Championships 2026 | Rapid | Women',
      '6IfWO9Z4': 'FIDE World Rapid & Blitz Championships 2026 | Blitz | Open',
      at3BwiaH: 'FIDE World Rapid & Blitz Championships 2026 | Blitz | B',
      rsPSCskS: 'FIDE World Rapid & Blitz Championships 2026 | Blitz | Women',
      PVuyLaQd: 'FIDE World Rapid & Blitz Championships 2026 | Blitz | KO',
      ohoeQnUv: 'FIDE World Rapid & Blitz Championships 2026 | Blitz | KO W',
    }
    const calendar = async (query = '') =>
      (await call('/api/chess/calendar.ics?' + query)).text()
    const refetchList = () => invalidate(`chess-https://lichess.org${list}`)

    // The pause between requests would add up to more than the test limit
    let sleep: ReturnType<typeof spyOn<typeof Bun, 'sleep'>>
    afterEach(() => sleep.mockRestore())

    let run: string

    beforeEach(async () => {
      sleep = spyOn(Bun, 'sleep').mockResolvedValue(undefined)
      setSystemTime(new Date('2027-01-02T12:00:00Z'))
      const other = { tour: makeTour('3+2', 'Rilton Cup'), rounds: [] }
      responses = { [list]: () => Response.json(other) }
      // A new ID for each test, because the disk cache outlives them
      run = crypto.randomUUID()
      for (const [id, name] of Object.entries(missed)) {
        const tc = name.includes('Rapid |') ? '15+10' : '3+2'
        const round = {
          id: `${id}-${run}`,
          name: 'Round 1',
          url: `https://l.org/${id}`,
          startsAt: START,
          finishedAt: START + HOUR,
        }
        const games = [{ ...game1, id: `game-${id}`, status: '1-0' }]
        const bodies = {
          [`/api/broadcast/${id}`]: {
            tour: { ...makeTour(tc, name), id },
            rounds: [round],
          },
          [`/broadcast/${id}/players`]: [carlsen, yuffa],
          [`/api/broadcast/-/-/${id}-${run}`]: { games },
        }
        for (const [path, body] of Object.entries(bodies)) {
          responses[path] = () => Response.json(body)
          await invalidate(`chess-https://lichess.org${path}`)
        }
      }
    })

    test('fetches them once, then uses the history', async () => {
      const first = await calendar('showGames=true')
      for (const id of Object.keys(missed)) {
        expect(first).toContain(`UID:lichess-game-game-${id}`)
      }
      expect(first).toContain('SUMMARY:✅ Carlsen 1-0 Yuffa')
      expect(requested.toSorted()).toEqual(Object.keys(responses).toSorted())

      requested = []
      await refetchList()
      const second = await calendar('showGames=true')
      expect(second.match(/UID:.*/g)?.toSorted()).toEqual(
        first.match(/UID:.*/g)?.toSorted()
      )
      const options = await call('/api/chess/options?field=players')
      expect(await options.text()).toContain('Carlsen, Magnus (NOR)')
      expect(requested).toEqual([list])
    })

    test('a subscription with filters does not hide them from others', async () => {
      const blitz = await calendar('timeControls=blitz')
      expect(blitz).toContain('UID:lichess-round-6IfWO9Z4')
      expect(blitz).not.toContain('UID:lichess-round-wUgQa6Qd')
      expect(await calendar()).toContain('UID:lichess-round-wUgQa6Qd')
    })

    test('continues after a failure', async () => {
      const path = `/api/broadcast/-/-/ohoeQnUv-${run}`
      const respond = responses[path] as () => Response
      responses[path] = () => new Response('', { status: 500 })
      await expect(calendar()).rejects.toThrow('500')

      responses[path] = respond
      requested = []
      expect(await calendar()).toContain('UID:lichess-round-ohoeQnUv')
      expect(requested).toEqual([path])
    })

    test('offers their players before any calendar is fetched', async () => {
      const options = await call('/api/chess/options?field=players')
      expect(await options.text()).toContain('Carlsen, Magnus (NOR)')
    })

    test('skips removed tournaments, but not failed ones', async () => {
      const path = '/api/broadcast/ohoeQnUv'
      // No earlier test may have left a cached copy to fall back on
      const noCache = spyOn(Bun, 'file').mockReturnValue({
        exists: async () => false,
      } as unknown as ReturnType<typeof Bun.file>)
      try {
        responses[path] = () => new Response('', { status: 500 })
        await expect(calendar()).rejects.toThrow('500')

        delete responses[path]
        const events = await calendar()
        expect(events).toContain('UID:lichess-round-PVuyLaQd')
        expect(events).not.toContain('UID:lichess-round-ohoeQnUv')
      } finally {
        noCache.mockRestore()
      }
    })

    test('does not fetch them again after the history expires', async () => {
      await calendar()
      setSystemTime(new Date('2027-04-01T12:00:00Z'))
      requested = []
      await refetchList()
      expect(await calendar()).not.toContain('BEGIN:VEVENT')
      expect(requested).toEqual([list])
    })
  })

  test('a published roster still excludes a provisional round after delisting', async () => {
    const list = '/api/broadcast?nb=100'
    const tour = { ...makeTour(), id: 'provisional' }
    const rounds = [
      {
        id: 'early',
        name: 'Final',
        url: tour.url,
        startsAt: Date.now() - HOUR,
      },
    ]
    responses[list] = () => new Response(JSON.stringify({ tour, rounds }))
    responses['/broadcast/provisional/players'] = () => Response.json([])
    responses['/api/broadcast/-/-/early'] = () => Response.json({ games: [] })
    const calendar = async () =>
      (await call('/api/chess/calendar.ics?nationalities=NOR')).text()
    expect(await calendar()).toContain('UID:lichess-round-early')
    responses['/broadcast/provisional/players'] = () => Response.json([yuffa])
    await invalidate('chess-https://lichess.org/broadcast/provisional/players')
    expect(await calendar()).not.toContain('BEGIN:VEVENT')
    responses[list] = () => new Response('')
    await invalidate('chess-https://lichess.org/api/broadcast?nb=100')
    expect(await calendar()).not.toContain('BEGIN:VEVENT')
  })

  test('filtered out tournaments cost no extra requests', async () => {
    const response = await call(
      '/api/chess/calendar.ics?timeControls=classical'
    )

    expect(await response.text()).not.toContain('BEGIN:VEVENT')
    expect(requested).toEqual(['/api/broadcast?nb=100'])
  })

  test('fails instead of returning a partial calendar, then backs off', async () => {
    const roundPath = Object.keys(responses).find(p => p.includes('/-/-/'))
    responses[roundPath as string] = () => new Response('', { status: 429 })

    await expect(call('/api/chess/calendar.ics')).rejects.toThrow('429')
    await expect(call('/api/chess/calendar.ics')).rejects.toThrow('try again')

    expect(requested.filter(path => path === roundPath)).toHaveLength(1)
  })

  test('shows rounds by default and keeps old subscriptions per game', async () => {
    const getSummary = async (query: string) => {
      const response = await call(`/api/chess/calendar.ics?${query}`)
      return /SUMMARY:.*/.exec(await response.text())?.[0]
    }
    const round = 'SUMMARY:♟️ FIDE World Rapid Championship | Open – Round 1'
    const game = 'SUMMARY:♟️ Carlsen – Yuffa'

    expect(await getSummary('')).toBe(round)
    expect(await getSummary('groupBy=round')).toBe(round)
    expect(await getSummary('showGames=true')).toBe(game)
    expect(await getSummary('groupBy=game')).toBe(game)
    expect(await getSummary('groupBy=game&showGames=false')).toBe(round)
  })

  test('filters on players only once they are published', async () => {
    const path = '/api/chess/calendar.ics?nationalities=USA'
    expect(await (await call(path)).text()).not.toContain('BEGIN:VEVENT')

    const playersPath = Object.keys(responses).find(p => p.endsWith('/players'))
    const roundPath = Object.keys(responses).find(p => p.includes('/-/-/'))
    responses[playersPath as string] = () => Response.json([])
    responses[roundPath as string] = () => Response.json({ games: [] })
    await invalidate(`chess-https://lichess.org${playersPath}`)
    const calendar = await (await call(path)).text()
    expect(calendar).toContain('Round 1')
    expect(calendar).toContain('Round 2')
  })

  test('rejects unknown parameter values', async () => {
    expect(
      (await call('/api/chess/calendar.ics?timeControls=bullet')).status
    ).toBe(400)
  })

  test('serves player options by FIDE ID', async () => {
    const response = await call('/api/chess/options?field=players')

    expect(await response.json()).toEqual({
      options: [
        { value: '1503014', label: 'Carlsen, Magnus (NOR)' },
        { value: '24131423', label: 'Yuffa, Daniil (ESP)' },
      ],
    })
  })

  test('serves static options without calling Lichess', async () => {
    const response = await call('/api/chess/options?field=nationalities')
    const { options } = (await response.json()) as {
      options: Array<{ value: string; label: string }>
    }

    expect(options).toContainEqual({ value: 'NOR', label: 'Norway' })
    expect(requested).toEqual([])
  })
})
