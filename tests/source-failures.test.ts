import { afterAll, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import * as cache from '../src/server/cache.ts'

const request = spyOn(cache, 'default')
const { default: ibu } = await import('../src/integrations/ibu/definition.ts')
const { default: tomorrowland } =
  await import('../src/integrations/tomorrowland/definition.ts')

/** Answers for the URLs that contain a key. Other requests fail. */
let answers: Record<string, unknown>

beforeEach(() => {
  request.mockImplementation((async (url: string) => {
    const key = Object.keys(answers).find(part => url.includes(part))
    if (!key) throw new Error('Source is down')
    return answers[key]
  }) as typeof cache.default)
})
afterAll(() => request.mockRestore())

async function get(integration: typeof ibu, path: string): Promise<Response> {
  const url = new URL(path, 'http://localhost')
  const route = integration.routes.find(r => r.path === url.pathname)
  if (!route) throw new Error(`No route for ${url.pathname}`)
  return route.handler(new Request(url.href))
}

const stop = {
  EventId: 'E1',
  SeasonId: '2627',
  Level: 1,
  StartDate: '2099-01-01T00:00:00Z',
  EndDate: '2099-01-04T00:00:00Z',
}

describe('failed sources', () => {
  test('a biathlon outage fails the preview but keeps the calendar', async () => {
    answers = {}

    expect((await get(ibu, '/api/ibu/preview')).status).toBe(502)
    expect((await get(ibu, '/api/ibu/wc.ics')).status).toBe(200)
  })

  test('races that fail to load fail the preview only when shown', async () => {
    answers = { 'Events?': [stop] }
    const path = '/api/ibu/preview?season=2627&includeEvents=true'

    expect((await get(ibu, path)).status).toBe(502)
    expect((await get(ibu, `${path}&includeComps=false`)).status).toBe(200)
  })

  test('a failed earlier season, used only for estimates, is ignored', async () => {
    answers = { 'SeasonId=2627': [stop], 'EventId=E1': [] }

    const path = '/api/ibu/preview?season=2627&includeEvents=true'
    expect((await get(ibu, path)).status).toBe(200)
    expect((await get(ibu, '/api/ibu/preview?season=2728')).status).toBe(502)
  })

  test('existing subscriptions with an unknown season keep working', async () => {
    answers = { 'Events?': [] }

    for (const path of ['/api/ibu/wc.ics', '/api/ibu/preview']) {
      expect((await get(ibu, `${path}?season=all`)).status).toBe(200)
    }
  })

  test('a Tomorrowland outage fails the preview but keeps the calendar', async () => {
    answers = {}

    const query = '?weekend=W1'
    const preview = await get(tomorrowland, `/api/tomorrowland/preview${query}`)
    const calendar = await get(
      tomorrowland,
      `/api/tomorrowland/lineup.ics${query}`
    )
    expect(preview.status).toBe(502)
    expect(calendar.status).toBe(200)
  })
  test('a Tomorrowland outage never answers with empty choices', async () => {
    answers = {}

    for (const field of ['artists', 'stages']) {
      const path = `/api/tomorrowland/options?weekend=W1&field=${field}`
      await expect(get(tomorrowland, path)).rejects.toThrow('loaded')
    }
  })
})

test('validates seasons on both endpoints before loading any source', async () => {
  request.mockClear()
  for (const path of ['/api/ibu/wc.ics', '/api/ibu/preview']) {
    for (const season of ['2026', '2600', 'winter', '2627 extra']) {
      expect((await get(ibu, `${path}?season=${season}`)).status).toBe(400)
    }
  }
  expect(request).not.toHaveBeenCalled()
})

test('validates picker dependencies before loading any source', async () => {
  request.mockClear()
  for (const query of [
    'field=artists',
    'field=artists&weekend=W3',
    'field=stages&weekend=other',
  ]) {
    expect(
      (await get(tomorrowland, `/api/tomorrowland/options?${query}`)).status
    ).toBe(400)
  }
  expect(request).not.toHaveBeenCalled()
})
