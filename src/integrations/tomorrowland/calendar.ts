import type { IcsCalendar } from 'ts-ics'
import { performanceToEvent } from './events.ts'
import type {
  TomorrowlandPerformance,
  TomorrowlandQueryParams,
  TomorrowlandStageInfo,
} from './types.ts'

function filterPerformances(
  performances: TomorrowlandPerformance[],
  params: TomorrowlandQueryParams
): TomorrowlandPerformance[] {
  let filtered = performances

  if (params.artists && params.artists.length > 0) {
    const artistFilters = params.artists.map(a => a.toLowerCase())
    filtered = filtered.filter(p =>
      artistFilters.some(
        filter =>
          p.name.toLowerCase().includes(filter) ||
          p.artists.some(a => a.name.toLowerCase().includes(filter))
      )
    )
  }

  if (params.stages && params.stages.length > 0) {
    const stageFilters = params.stages.map(s => s.toLowerCase())
    filtered = filtered.filter(p =>
      stageFilters.some(filter => p.stage.name.toLowerCase().includes(filter))
    )
  }

  return filtered
}

export function buildCalendar(
  performances: TomorrowlandPerformance[],
  params: TomorrowlandQueryParams,
  stages: TomorrowlandStageInfo[] = []
): IcsCalendar {
  const filtered = filterPerformances(performances, params)

  const icsEvents = filtered.map(performance =>
    performanceToEvent(performance, stages)
  )

  const weekendLabel = params.weekend === 'W1' ? 'Weekend 1' : 'Weekend 2'

  return {
    version: { value: '2.0' },
    prodId: { value: '-//Livecal//Tomorrowland//EN' },
    names: [{ value: `Tomorrowland 2026 ${weekendLabel}` }],
    events: icsEvents,
  }
}
