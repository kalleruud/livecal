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
    version: '2.0',
    prodId: '-//Livecal//IBU Biathlon World Cup//EN',
    name: 'IBU Biathlon World Cup',
    events: toIcsEvents({ events, competitions, results }, params),
  }
}
