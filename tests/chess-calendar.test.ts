import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { generateIcsCalendar } from 'ts-ics'
import { fetchPairings, resetState } from '../src/integrations/chess/api.ts'
import chessIntegration from '../src/integrations/chess/definition.ts'
import { tournamentsToEvents } from '../src/integrations/chess/events.ts'
import {
  estimateRoundDuration,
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

const HOUR = 60 * 60 * 1000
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

function makeTour(tc?: string, name = 'World Rapid | Open'): ChessTour {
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
  return tournamentsToEvents([tournament], { groupBy: 'round', ...params })
}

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

  test('estimates the duration from both clocks', () => {
    expect(estimateRoundDuration(makeTour('90 min + 30 sec / move'))).toBe(
      4 * HOUR
    )
    expect(
      estimateRoundDuration(makeTour('90 min / 40 moves + 30 min + 30 sec'))
    ).toBe(5 * HOUR)
    expect(estimateRoundDuration(makeTour('1h30 + 30s'))).toBe(4 * HOUR)
  })
})

describe('chess events per round', () => {
  test('creates one event per round with its games', () => {
    const events = eventsFor()

    expect(events).toHaveLength(2)
    expect(events[0]).toMatchObject({
      uid: 'lichess-round-r1',
      summary: '♟️ World Rapid | Open – Round 1',
      location: 'Istanbul, Türkiye',
      url: 'https://l.org/r1',
      start: { date: new Date(START) },
      end: { date: new Date(START + 50 * 60 * 1000) },
    })
    expect(events[0]?.description).toContain(
      'GM Carlsen, Magnus (NOR, 2804) – GM Yuffa, Daniil (ESP, 2577)'
    )
  })

  test('nationality and player filters add together', () => {
    const [norwegian] = eventsFor({ nationalities: ['nor'] })
    expect(norwegian?.description).toContain('Carlsen')
    expect(norwegian?.description).not.toContain('Caruana')

    const [both] = eventsFor({ nationalities: ['NOR'], players: ['2020009'] })
    expect(both?.description).toContain('Carlsen')
    expect(both?.description).toContain('Caruana')
  })

  test('time control narrows the result', () => {
    expect(eventsFor({ timeControls: ['rapid'] })).toHaveLength(2)
    expect(eventsFor({ timeControls: ['classical', 'blitz'] })).toEqual([])
  })

  test('lists expected players by rating until pairings are published', () => {
    const round2 = eventsFor({ nationalities: ['USA', 'NOR'] })[1]

    expect(round2?.description).toContain(
      'Pairings not published. Expected players:\nGM Carlsen, Magnus (NOR, 2804)\nGM Caruana, Fabiano (USA, 2792)'
    )
  })

  test('skips rounds where the selected player is not paired', () => {
    const tournament = makeTournament({ games: new Map([['r1', [game2]]]) })
    const events = eventsFor({ players: ['1503014'] }, tournament)

    expect(events.map(event => event.uid)).toEqual(['lichess-round-r2'])
  })

  test('without a player list, only the unfiltered calendar shows rounds', () => {
    const tournament = makeTournament({ players: [], games: new Map() })

    expect(eventsFor({}, tournament)).toHaveLength(2)
    expect(eventsFor({ nationalities: ['NOR'] }, tournament)).toEqual([])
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

    expect(first?.end).toEqual({ date: new Date(START + 2 * HOUR) })
    expect(second?.end).toEqual({ date: new Date(START + 6 * HOUR) })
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

    expect(event?.summary).toStartWith('✅')
    expect(event?.description).toContain('(NOR, 2804) ½-½ GM Yuffa')
  })

  test('shortens long game lists', () => {
    const games = Array.from({ length: 25 }, (_, i) => ({
      ...game1,
      id: `g${i}`,
    }))
    const tournament = makeTournament({ games: new Map([['r1', games]]) })

    expect(eventsFor({}, tournament)[0]?.description).toEndWith('… and 5 more')
  })
})

describe('chess partial pairings', () => {
  const tournament = makeTournament({
    pairings: new Map([['r1', { games: [game2], isComplete: false }]]),
  })

  test.each(['round', 'game'] as const)(
    'keeps the round for unpaired players when grouped by %s',
    groupBy => {
      const events = eventsFor({ groupBy, players: ['1503014'] }, tournament)

      expect(events[0]?.uid).toBe('lichess-round-r1')
      expect(events[0]?.description).toContain('Expected players:\nGM Carlsen')
    }
  )
})

test('omits the pairing notice when all selected players are paired', () => {
  const tournament = makeTournament({
    pairings: new Map([['r1', { games: [game1], isComplete: false }]]),
  })
  const [event] = eventsFor({ players: ['1503014'] }, tournament)

  expect(event?.description).toContain('GM Yuffa')
  expect(event?.description).not.toContain('Pairings not published')
})

describe('chess placeholder pairings', () => {
  const getUids = (nextGames: ChessGame[], nextStatus = '*') =>
    eventsFor(
      { groupBy: 'game' },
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
    ).map(event => event.uid)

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
    const events = eventsFor({ groupBy: 'game', nationalities: ['NOR', 'USA'] })

    expect(events.map(event => event.uid)).toEqual([
      'lichess-game-g1',
      'lichess-game-g2',
      'lichess-round-r2',
    ])
    expect(events[0]).toMatchObject({
      summary: '♟️ Carlsen – Yuffa',
      url: 'https://l.org/r1/g1',
    })
    expect(events[0]?.description).toContain('World Rapid | Open\nRound 1')
    expect(events[1]?.summary).toBe('♟️ Praggnanandhaa R – Caruana')
  })

  test('excludes other games in the round', () => {
    const events = eventsFor({ groupBy: 'game', players: ['1503014'] })

    expect(events.map(event => event.uid)).toEqual([
      'lichess-game-g1',
      'lichess-round-r2',
    ])
  })

  test('shows the result of a finished game', () => {
    const tournament = makeTournament({
      games: new Map([['r1', [{ ...game1, status: '1-0' }]]]),
    })

    expect(eventsFor({ groupBy: 'game' }, tournament)[0]?.summary).toBe(
      '✅ Carlsen 1-0 Yuffa'
    )
  })

  test('generates valid ICS output', () => {
    const ics = generateIcsCalendar({
      version: '2.0',
      prodId: '-//Livecal//Chess//EN',
      name: 'Chess',
      events: eventsFor({ groupBy: 'game', players: ['1503014'] }),
    })

    expect(ics).toContain('UID:lichess-game-g1')
    expect(ics).toContain('SUMMARY:♟️ Carlsen – Yuffa')
    expect(ics).toContain('DTSTART:20261226T110500Z')
    expect(ics).toContain('DTEND:20261226T115500Z')
  })
})

describe('chess board sections', () => {
  const makeSection = (id: string, boards: string, games: ChessGame[]) =>
    makeTournament({
      tour: {
        ...makeTour('15 min + 10 sec', `World Rapid | Open | ${boards}`),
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
      groupBy: 'round',
      players: ['1503014'],
    })

    expect(events.map(event => event.summary)).toEqual([
      '♟️ World Rapid | Open – Round 1',
      '♟️ World Rapid | Open – Round 2',
    ])
    expect(events[0]?.description).toContain('GM Yuffa')
    expect(events[1]?.description?.match(/Carlsen/g)).toHaveLength(1)
  })

  test('keeps UIDs stable and links each game to its own section', () => {
    const uids = [
      [top, rest],
      [rest, top],
    ].map(sections =>
      tournamentsToEvents(sections, { groupBy: 'round' }).map(e => e.uid)
    )
    expect(uids[0]).toEqual(uids[1] as string[])

    const games = tournamentsToEvents([top, rest], { groupBy: 'game' })
    expect(games.find(e => e.uid === 'lichess-game-g1')?.url).toBe(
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
    expect(
      tournamentsToEvents([top, extra], { groupBy: 'round' })
    ).toHaveLength(3)
    expect(
      tournamentsToEvents([extra, top], { groupBy: 'round' })
    ).toHaveLength(3)
  })

  test.each(['round', 'game'] as const)(
    'keeps players of an unpublished section when grouped by %s',
    groupBy => {
      const unpublished = makeSection('b', 'Boards 1-30', [])
      const events = tournamentsToEvents([unpublished, rest], {
        groupBy,
        players: ['1503014', '2020009'],
      })
      const round1 = events.find(e => e.uid === 'lichess-round-a1')

      expect(round1?.description).toContain('Expected players:\nGM Carlsen')
      expect(round1?.description?.split('Expected players')[1]).not.toContain(
        'Caruana'
      )
      expect(events.some(e => e.uid === 'lichess-game-g2')).toBe(
        groupBy === 'game'
      )
    }
  )

  test('merges a round that the first section lacks', () => {
    const [round1] = rest.rounds
    const first = { ...rest, rounds: [round1!] }
    const events = tournamentsToEvents(
      [first, top, makeSection('c', 'Boards 61+', [])],
      { groupBy: 'round', players: ['1503014'] }
    )

    expect(events.map(event => event.uid)).toEqual([
      'lichess-round-a1',
      'lichess-round-b2',
    ])
  })

  test('keeps expected players when another section lacks the round', () => {
    const lower = { ...rest, rounds: rest.rounds.slice(1) }
    const upper = makeSection('b', 'Boards 1-30', [game2])
    const events = tournamentsToEvents([lower, upper], {
      groupBy: 'round',
      players: ['1503014'],
    })

    expect(events.map(event => event.uid)).toContain('lichess-round-b1')
  })

  test('uses a known start time and keeps distant rounds apart', () => {
    const untimed = {
      ...rest,
      rounds: rest.rounds.map(r => ({ ...r, startsAt: undefined })),
    }
    const [event] = tournamentsToEvents([untimed, top], { groupBy: 'round' })
    expect(event?.start).toEqual({ date: new Date(START) })

    const nextDay = {
      ...rest,
      rounds: rest.rounds.map(r => ({
        ...r,
        startsAt: (r.startsAt ?? 0) + 24 * HOUR,
      })),
    }
    expect(
      tournamentsToEvents([top, nextDay], { groupBy: 'round' })
    ).toHaveLength(4)
  })

  test('merges rounds whose start times differ slightly', () => {
    const delayed = {
      ...rest,
      rounds: rest.rounds.map(r => ({ ...r, startsAt: (r.startsAt ?? 0) + 1 })),
    }
    expect(
      tournamentsToEvents([top, delayed], { groupBy: 'round' })
    ).toHaveLength(2)
  })

  test('does not merge different tournaments', () => {
    const women = makeSection('c', 'Women', [])
    expect(
      tournamentsToEvents([top, women], { groupBy: 'round' })
    ).toHaveLength(4)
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

  test('requests only high tiers and nearby pairings, one at a time', async () => {
    const calls = await Promise.all([
      call('/api/chess/calendar.ics?players=1503014&groupBy=game'),
      call('/api/chess/calendar.ics?players=1503014'),
    ])

    const [perGame, perRound] = await Promise.all(calls.map(r => r.text()))
    expect(perGame).toContain('SUMMARY:♟️ Carlsen – Yuffa')
    expect(perRound).toContain('SUMMARY:♟️ World Rapid | Open – Round 1')
    expect(requested.toSorted()).toEqual(Object.keys(responses).toSorted())
    expect(maxActive).toBe(1)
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
    await expect(call('/api/chess/calendar.ics')).rejects.toThrow('rate limit')

    expect(requested.filter(path => path === roundPath)).toHaveLength(1)
  })

  test('rejects unknown parameter values', async () => {
    expect((await call('/api/chess/calendar.ics?groupBy=day')).status).toBe(400)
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
