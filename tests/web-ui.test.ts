import { describe, expect, test } from 'bun:test'
import {
  buildQuery,
  clearDependents,
  restoreFilters,
  toggleItem,
} from '../src/static/filters.js'
import {
  buildHttpCalendarUrl,
  buildOptionsUrl,
  getNextOptionIndex,
  getRenderedOptionIndex,
  resolveActiveOptionIndex,
} from '../src/static/multi-select.js'
import {
  describeDistance,
  describeTime,
  dropFinished,
  groupByDay,
} from '../src/static/schedule.js'
import chess from '../src/integrations/chess/definition.ts'
import ibu from '../src/integrations/ibu/definition.ts'
import tomorrowland from '../src/integrations/tomorrowland/definition.ts'

const NORWAY = { value: 'NOR', label: 'Norway' }
const INDIA = { value: 'IND', label: 'India' }

describe('filters', () => {
  test('the default filters give the plain calendar URL', () => {
    const filters = restoreFilters(ibu.paramMetadata, null)

    expect(filters).toEqual({
      season: '',
      gender: '',
      includeEvents: false,
      includeComps: true,
    })
    expect(buildQuery(ibu.paramMetadata, filters)).toBe('')
  })

  test('only filters that differ from the defaults reach the URL', () => {
    const filters = {
      season: '2627',
      gender: 'W',
      includeEvents: true,
      includeComps: false,
    }

    expect(buildQuery(ibu.paramMetadata, filters)).toBe(
      '?gender=W&includeComps=false&includeEvents=true&season=2627'
    )
  })

  test('a required select starts on its first option', () => {
    const filters = restoreFilters(tomorrowland.paramMetadata, null)

    expect(buildQuery(tomorrowland.paramMetadata, filters)).toBe('?weekend=W1')
  })

  test('multi-selects join their values, not their labels', () => {
    const filters = {
      ...restoreFilters(chess.paramMetadata, null),
      nationalities: [NORWAY, INDIA],
    }

    expect(buildQuery(chess.paramMetadata, filters)).toBe(
      '?groupBy=round&nationalities=NOR%2CIND'
    )
  })

  test('saved filters survive, but values that no longer fit are dropped', () => {
    const saved = {
      groupBy: 'tournament',
      timeControls: 'rapid',
      nationalities: [NORWAY],
      players: [{ value: 1503014 }],
      removedFilter: 'yes',
    }

    expect(restoreFilters(chess.paramMetadata, saved)).toEqual({
      groupBy: 'round',
      timeControls: [],
      nationalities: [NORWAY],
      players: [],
    })
  })

  test('saved choices that are no longer offered are dropped', () => {
    const rapid = { value: 'rapid', label: 'Rapid' }
    const saved = {
      timeControls: [rapid, { value: 'bullet', label: 'Bullet' }],
    }

    expect(restoreFilters(chess.paramMetadata, saved)).toMatchObject({
      timeControls: [],
    })
    expect(
      restoreFilters(chess.paramMetadata, { timeControls: [rapid] })
    ).toMatchObject({ timeControls: [rapid] })
  })

  test('changing the weekend clears the artists and stages chosen for it', () => {
    const filters = {
      weekend: 'W2',
      artists: [{ value: 'Alesso', label: 'Alesso' }],
      stages: [{ value: 'CORE', label: 'CORE' }],
    }

    const { paramMetadata } = tomorrowland
    expect(clearDependents(paramMetadata, filters, 'weekend')).toEqual({
      weekend: 'W2',
      artists: [],
      stages: [],
    })
    expect(clearDependents(paramMetadata, filters, 'stages')).toEqual(filters)
  })

  test('toggling adds an option once and removes it again', () => {
    const selected = toggleItem([NORWAY], INDIA)

    expect(selected).toEqual([NORWAY, INDIA])
    expect(toggleItem(selected, NORWAY)).toEqual([INDIA])
  })

  test('chess time controls are offered inline instead of in a picker', () => {
    const param = chess.paramMetadata.find(p => p.name === 'timeControls')

    expect(param?.options?.map(option => option.label)).toEqual([
      'Classical',
      'Rapid',
      'Blitz',
    ])
  })
})

describe('schedule', () => {
  const now = new Date(2026, 11, 26, 18, 0)
  const at = (day: number, hour: number) =>
    new Date(2026, 11, day, hour).toISOString()

  test('groups events by local day', () => {
    const days = groupByDay(
      [
        { start: at(27, 9), title: 'a' },
        { start: at(27, 23), title: 'b' },
        { start: at(28, 0), title: 'c' },
      ],
      now
    )

    expect(days.map(({ day }) => day.getDate())).toEqual([27, 28])
    expect(days[0]?.events).toHaveLength(2)
  })

  test('an event under way belongs to today', () => {
    const running = { start: '2026-12-24', allDay: true }
    const started = { start: at(26, 16), allDay: false }

    const [today, ...rest] = groupByDay([running, started], now)

    expect(rest).toEqual([])
    expect(today?.day.getDate()).toBe(26)
    expect(describeTime(running, now)).toBe('All day')
    expect(describeTime(started, now)).toBe('Now')
    expect(describeTime({ start: at(27, 9) }, now)).toBe('09:00')
  })

  test('all-day events stay on their date in every time zone', () => {
    const [group] = groupByDay([{ start: '2027-01-02', allDay: true }], now)

    expect(group?.day).toEqual(new Date(2027, 0, 2))
  })

  test('saved events are hidden once they are over', () => {
    const over = { start: at(26, 15), end: at(26, 17) }
    const running = { start: at(26, 16), end: at(26, 19) }
    const today = { start: '2026-12-26', end: '2026-12-27', allDay: true }
    const yesterday = { start: '2026-12-25', end: '2026-12-26', allDay: true }

    expect(dropFinished([over, running, today, yesterday], now)).toEqual([
      running,
      today,
    ])
  })

  test('describes how far away a day is', () => {
    expect(describeDistance(new Date(2026, 11, 26), now)).toBe('Today')
    expect(describeDistance(new Date(2026, 11, 27), now)).toBe('Tomorrow')
    expect(describeDistance(new Date(2027, 0, 2), now)).toBe('In 7 days')
  })
})

describe('option picker', () => {
  test('builds an absolute HTTP calendar URL with current filters', () => {
    expect(
      buildHttpCalendarUrl(
        'https://livecal.example',
        '/api/tomorrowland/lineup.ics?weekend=W1&artists=Alesso'
      )
    ).toBe(
      'https://livecal.example/api/tomorrowland/lineup.ics?weekend=W1&artists=Alesso'
    )
  })

  test('builds option URLs with and without a dependency', () => {
    const optionsEndpoint = '/api/chess/options?field=players'

    expect(buildOptionsUrl({ optionsEndpoint }, null)).toBe(optionsEndpoint)
    expect(
      buildOptionsUrl({ optionsEndpoint, dependsOn: 'weekend' }, 'W 1')
    ).toBe('/api/chess/options?field=players&weekend=W%201')
  })

  test('arrow navigation wraps through the filtered options', () => {
    expect(getNextOptionIndex(-1, 3, 1)).toBe(0)
    expect(getNextOptionIndex(0, 3, -1)).toBe(2)
    expect(getNextOptionIndex(2, 3, 1)).toBe(0)
    expect(getNextOptionIndex(1, 3, 1)).toBe(2)
    expect(getNextOptionIndex(0, 0, 1)).toBe(-1)
  })

  test('filter changes highlight the first matching option', () => {
    expect(getRenderedOptionIndex(4, 2, true)).toBe(0)
    expect(getRenderedOptionIndex(4, 2, false)).toBe(1)
    expect(getRenderedOptionIndex(0, 0, true)).toBe(-1)
  })

  test('keeps the toggled option highlighted after clearing search', () => {
    const options = [
      { value: 'A Little Sound' },
      { value: 'A.N.I.' },
      { value: 'Adrián Mills' },
    ]

    expect(resolveActiveOptionIndex(options, 0, false, 'Adrián Mills')).toBe(2)
    expect(resolveActiveOptionIndex(options, 2, false, 'Missing')).toBe(2)
  })
})
