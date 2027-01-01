import { describe, expect, test } from 'bun:test'
import type { IcsEvent } from 'ts-ics'
import { createIntegration } from '../src/integrations/framework/index.ts'
import {
  type CalendarPreview,
  createPreview,
} from '../src/integrations/framework/preview.ts'
import { dropFinished } from '../src/static/schedule.js'

const NOW = new Date('2026-12-26T17:00:00Z')

function timed(summary: string, start: string, end: string) {
  return {
    uid: { value: summary },
    stamp: { date: NOW },
    start: { date: new Date(start) },
    end: { date: new Date(end) },
    summary: { value: summary },
  }
}

function allDay(summary: string, start: string, end: string): IcsEvent {
  return {
    ...timed(summary, start, end),
    start: { date: new Date(start), type: 'DATE' },
    end: { date: new Date(end), type: 'DATE' },
  }
}

const finished = timed('Finished', '2026-12-26T14:00Z', '2026-12-26T16:00Z')
const running = timed('Running', '2026-12-26T16:00Z', '2026-12-26T18:00Z')
const later = timed('Later', '2027-01-02T10:25Z', '2027-01-02T11:00Z')

describe('createPreview', () => {
  test('lists running and future events in order', () => {
    const preview = createPreview([later, finished, running], NOW)

    expect(preview.upcoming).toBe(true)
    expect(preview.events.map(event => event.title)).toEqual([
      'Running',
      'Later',
    ])
    expect(preview.events[1]).toMatchObject({
      start: '2027-01-02T10:25:00.000Z',
      end: '2027-01-02T11:00:00.000Z',
      allDay: false,
    })
  })

  test('falls back to the last event when all are over', () => {
    const older = timed('Older', '2026-07-17T10:00Z', '2026-07-17T11:00Z')

    expect(createPreview([finished, older], NOW)).toMatchObject({
      upcoming: false,
      events: [{ title: 'Finished' }],
    })
    expect(createPreview([], NOW)).toEqual({ upcoming: false, events: [] })
  })

  test('sends all-day events as dates and keeps them for the whole day', () => {
    const today = allDay('Today', '2026-12-26', '2026-12-26')

    expect(createPreview([today], NOW)).toMatchObject({
      upcoming: true,
      events: [{ start: '2026-12-26', end: '2026-12-27', allDay: true }],
    })
  })

  test('sends the same dates as the calendar when all-day times are not midnight', () => {
    const noon = allDay('Noon', '2026-12-26T12:00Z', '2026-12-26T23:59Z')

    expect(createPreview([noon], NOW).events).toMatchObject([
      { start: '2026-12-26', end: '2026-12-27' },
    ])
  })

  test('keeps all-day events until the day is over in every time zone', () => {
    const event = allDay('Today', '2026-12-26', '2026-12-27')
    const isUpcoming = (now: string) =>
      createPreview([event], new Date(now)).upcoming

    expect(isUpcoming('2026-12-27T11:59Z')).toBe(true)
    expect(isUpcoming('2026-12-27T12:00Z')).toBe(false)
  })

  test('events that are over for the user do not push out the next ones', () => {
    const sets = ['2026-12-26', '2026-12-27'].flatMap(day =>
      Array<IcsEvent>(25).fill(allDay(day, day, day))
    )
    // Just after midnight, and the next morning, in Europe/Oslo
    for (const time of ['2026-12-26T23:30Z', '2026-12-27T09:00Z']) {
      const { events } = createPreview(sets, new Date(time))
      const midnight = new Date(2026, 11, 27)

      expect(dropFinished(events, midnight).map(event => event.title)).toEqual(
        Array(20).fill('2026-12-27')
      )
    }
  })

  test('limits the number of events', () => {
    expect(
      createPreview(Array<IcsEvent>(50).fill(later), NOW).events
    ).toHaveLength(20)
  })
})

describe('preview endpoint', () => {
  let isComplete = true
  const integration = createIntegration<IcsEvent[], { category?: string }>(
    {
      id: 'stub',
      name: 'Stub',
      calendar: { prodId: '-//Livecal//Stub//EN', name: 'Stub' },
      endpoint: 'calendar.ics',
      params: {
        category: {
          type: 'select',
          label: 'Category',
          options: [
            { value: 'a', label: 'A' },
            { value: 'b', label: 'B' },
          ],
        },
      },
      isComplete: () => isComplete,
      fetchData: async () => [
        timed('a', '2999-01-01T10:00Z', '2999-01-01T11:00Z'),
        timed('b', '2999-01-02T10:00Z', '2999-01-02T11:00Z'),
      ],
      toEvents: (events, { category }) =>
        events.filter(event => !category || event.summary?.value === category),
    },
    { validate: ({ category }) => (category === 'b' ? 'B is closed' : null) }
  )

  async function get(path: string): Promise<Response> {
    const url = new URL(path, 'http://localhost')
    const route = integration.routes.find(r => r.path === url.pathname)
    if (!route) throw new Error(`No route for ${url.pathname}`)
    return route.handler(new Request(url.href))
  }

  test('shows the same events as the calendar with the same filters', async () => {
    for (const query of ['', '?category=a']) {
      const ics = await (await get(integration.calendarPath + query)).text()
      const response = await get(integration.previewPath + query)
      const preview = (await response.json()) as CalendarPreview

      const titles = Array.from(
        ics.matchAll(/^SUMMARY:(.*?)\r?$/gm),
        match => match[1] ?? ''
      )
      expect(preview.events.map(event => event.title)).toEqual(titles)
    }
  })

  test('explains invalid filters', async () => {
    const unknown = await get('/api/stub/preview?category=c')
    expect(unknown.status).toBe(400)
    expect(await unknown.text()).toContain('Invalid value for category')

    const refused = await get('/api/stub/preview?category=b')
    expect(refused.status).toBe(400)
    expect(await refused.text()).toBe('B is closed')
  })
  test('reports a failed source instead of an empty calendar', async () => {
    isComplete = false
    const preview = await get(integration.previewPath)
    const calendar = await get(integration.calendarPath)
    isComplete = true

    expect(preview.status).toBe(502)
    expect(calendar.status).toBe(200)
  })
})
