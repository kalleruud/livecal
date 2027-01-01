import type { IcsCalendar } from 'ts-ics'
import { toIcsEvents } from './events.ts'
import type {
  IBUCompetition,
  IBUEvent,
  IBUQueryParams,
  IBUResultsData,
} from './types.ts'

export function buildCalendar(
  events: IBUEvent[],
  competitions: Map<string, IBUCompetition[]>,
  results: Map<string, IBUResultsData>,
  params: IBUQueryParams
): IcsCalendar {
  return {
    version: { value: '2.0' },
    prodId: { value: '-//Livecal//IBU Biathlon World Cup//EN' },
    names: [{ value: 'IBU Biathlon World Cup' }],
    events: toIcsEvents({ events, competitions, results }, params),
  }
}
