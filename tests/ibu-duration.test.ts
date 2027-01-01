import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test'
import { buildCalendar } from '../src/integrations/ibu/calendar.ts'
import ibu from '../src/integrations/ibu/definition.ts'
import type {
  DisciplineId,
  IBUCompetition,
  IBUEvent,
  IBUResult,
  IBUResultsData,
} from '../src/integrations/ibu/types.ts'

const SCHEDULED = 1
const START_LIST = 3
const FINAL = 11

interface Race {
  id: string
  season?: string
  organizer?: string
  discipline?: DisciplineId
  category?: IBUCompetition['catId']
  status?: number
  results?: IBUResult[]
}

/** An athlete with their own start time, as in a sprint or individual */
const athlete = (startTime: string | null, totalTime: string | null = null) =>
  ({
    IsTeam: false,
    ShortName: 'A',
    Nat: 'NOR',
    Bib: '1',
    StartTime: startTime && `2026-12-10T${startTime}Z`,
    TotalTime: totalTime,
  }) as IBUResult

const team = (totalTime: string) => ({
  ...athlete(null, totalTime),
  IsTeam: true,
})

/** Every race is scheduled to start at 13:15 */
function getEnds(races: Race[], season?: string): Record<string, string> {
  const events: IBUEvent[] = []
  const competitions = new Map<string, IBUCompetition[]>()
  const results = new Map<string, IBUResultsData>()

  for (const race of races) {
    events.push({
      EventId: race.id,
      SeasonId: race.season ?? '2627',
      OrganizerId: race.organizer ?? 'ANN',
      Level: 1,
    } as IBUEvent)
    competitions.set(race.id, [
      {
        RaceId: race.id,
        DisciplineId: race.discipline ?? 'SP',
        catId: race.category ?? 'SW',
        StatusId: race.status ?? FINAL,
        StartTime: '2026-12-10T13:15:00Z',
      } as IBUCompetition,
    ])
    if (race.results) {
      results.set(race.id, {
        isStartList: race.status === START_LIST,
        results: race.results,
      })
    }
  }

  const calendar = buildCalendar(events, competitions, results, {
    season,
    includeEvents: false,
    includeComps: true,
  })
  return Object.fromEntries(
    (calendar.events ?? []).map(event => [
      event.uid.value,
      event.end?.date.toISOString().slice(11, 19) ?? '',
    ])
  )
}

/** Last start 14:05, last finish 14:30: 25 minutes later */
const pastSprint: Race = {
  id: 'past',
  season: '2526',
  results: [
    athlete('13:15:30', '20:00.0'),
    athlete('14:04:00', '26:00.0'),
    athlete('14:05:00', '21:00.0'),
  ],
}

describe('IBU race end', () => {
  test('finished interval race ends when the last athlete finishes', () => {
    // The second-to-last starter is the last one to finish
    expect(getEnds([pastSprint])).toEqual({ past: '14:30:00' })
  })

  test('start list sets the last start, history the time to finish', () => {
    const next: Race = {
      id: 'next',
      status: START_LIST,
      results: [
        athlete('13:15:30'),
        athlete('14:10:00'),
        athlete(null), // Reserve without a start time
      ],
    }
    expect(getEnds([pastSprint, next]).next).toBe('14:35:00')
  })

  test('interval race without a start list uses the usual last start', () => {
    const next: Race = { id: 'next', status: SCHEDULED }
    expect(getEnds([pastSprint, next]).next).toBe('14:30:00')
  })

  test('a race in progress is estimated from its start list', () => {
    const live: Race = {
      id: 'live',
      status: 4,
      results: [
        athlete('13:15:30', '20:00.0'),
        athlete('14:05:00'), // Still racing
      ],
    }
    expect(getEnds([pastSprint, live]).live).toBe('14:30:00')
  })

  test('a finished race follows a postponed start', () => {
    const postponed: Race = {
      id: 'late',
      results: [athlete('13:25:30', '20:00.0'), athlete('14:15:00', '21:00.0')],
    }
    expect(getEnds([postponed]).late).toBe('14:36:00')
  })

  test('ignores a wrong date on the start times', () => {
    const wrongDate = (start: string, total: string) => ({
      ...athlete(null, total),
      StartTime: `1900-01-01T${start}Z`,
    })
    const old: Race = {
      id: 'old',
      results: [
        wrongDate('13:15:30', '20:00.0'),
        wrongDate('14:05:30', '25:00.0'),
      ],
    }
    expect(getEnds([old]).old).toBe('14:30:00')
  })

  test('prefers races at the same location, then averages all', () => {
    const elsewhere: Race = {
      id: 'elsewhere',
      season: '2526',
      organizer: 'HOC',
      results: [athlete('14:05:00', '35:00.0')],
    }
    const upcoming = (id: string, organizer: string): Race => ({
      id,
      organizer,
      status: SCHEDULED,
    })
    const ends = getEnds([
      pastSprint,
      elsewhere,
      upcoming('same', 'ANN'),
      upcoming('new', 'OTE'),
    ])
    expect(ends.same).toBe('14:30:00')
    expect(ends.new).toBe('14:35:00')
  })

  test('falls back to 90 minutes without a comparable race', () => {
    const ends = getEnds([
      pastSprint,
      { id: 'men', category: 'SM', status: SCHEDULED },
      { id: 'individual', discipline: 'IN', status: SCHEDULED },
    ])
    expect(ends.men).toBe('14:45:00')
    expect(ends.individual).toBe('14:45:00')
  })

  test('pursuit times count from the first start', () => {
    const pursuit: Race = {
      id: 'pursuit',
      discipline: 'PU',
      results: [athlete(null, '30:00.0'), athlete(null, '35:00.0')],
    }
    const next: Race = { id: 'next', discipline: 'PU', status: SCHEDULED }
    expect(getEnds([pursuit, next])).toEqual({
      pursuit: '13:50:00',
      next: '13:50:00',
    })
  })

  test('relay ends with the last team that is not lapped', () => {
    const relay: Race = {
      id: 'relay',
      discipline: 'RL',
      results: [
        team('1:07:00.0'),
        team('1:15:00.0'),
        ...Array.from({ length: 5 }, () => team('Lapped')),
      ],
    }
    expect(getEnds([relay]).relay).toBe('14:30:00')
  })

  test('a selected season uses the previous one without showing it', () => {
    const next: Race = { id: 'next', status: SCHEDULED }
    expect(getEnds([pastSprint, next], '2627')).toEqual({ next: '14:30:00' })
  })
})

describe('IBU data loading', () => {
  afterEach(() => mock.restore())

  test('loads the previous season and only World Cup events', async () => {
    const requested: string[] = []
    spyOn(globalThis, 'fetch').mockImplementation((async (url: string) => {
      const { pathname, searchParams } = new URL(url)
      requested.push(
        `${pathname.split('/').at(-1)} ${[...searchParams.values()][0]}`
      )
      const season = searchParams.get('SeasonId')
      return Response.json(
        season
          ? [
              { EventId: `WC${season}`, SeasonId: season, Level: 1 },
              { EventId: `JUNIOR${season}`, SeasonId: season, Level: 3 },
            ]
          : []
      )
    }) as unknown as typeof fetch)

    const response = await ibu.routes[0]?.handler(
      new Request('http://localhost/api/ibu/wc.ics?season=0001')
    )

    expect(response?.status).toBe(200)
    expect(requested.sort()).toEqual([
      'Competitions WC0001',
      'Competitions WC9900',
      'Events 0001',
      'Events 9900',
    ])
  })
})
