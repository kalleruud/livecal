import { createIntegration } from '../framework/index.ts'
import { fetchCompetitions, fetchEvents, fetchResults } from './api.ts'
import { toIcsEvents, WORLD_CUP_LEVEL } from './events.ts'
import type { IBUData, IBUQueryParams } from './types.ts'

/** Calculate available seasons (current and previous) */
function getAvailableSeasons(): string[] {
  const now = new Date()
  const year = now.getFullYear() % 100
  const month = now.getMonth()
  const currentSeason = month >= 9 ? `${year}${year + 1}` : `${year - 1}${year}`
  const prevSeason =
    month >= 9 ? `${year - 1}${year}` : `${year - 2}${year - 1}`
  return [prevSeason, currentSeason]
}

/** Add the season before the requested one, to estimate when races end */
function withPreviousSeason(season: string): string[] {
  if (!/^\d{4}$/.test(season)) return [season]
  const startYear = Number(season.slice(0, 2))
  const previousStartYear = String((startYear + 99) % 100).padStart(2, '0')
  return [`${previousStartYear}${season.slice(0, 2)}`, season]
}

export default createIntegration<IBUData, IBUQueryParams>(
  {
    id: 'ibu',
    name: 'IBU Biathlon World Cup',

    calendar: {
      prodId: '-//Livecal//IBU Biathlon World Cup//EN',
      name: 'IBU Biathlon World Cup',
    },

    endpoint: 'wc.ics',

    params: {
      season: {
        type: 'text',
        label: 'Season',
        placeholder: 'e.g. 2526',
        description: 'Biathlon season (YXYY format)',
      },
      gender: {
        type: 'select',
        label: 'Gender',
        options: [
          { value: '', label: 'All' },
          { value: 'M', label: 'Men' },
          { value: 'W', label: 'Women' },
        ],
        validate: value => {
          if (value && !['', 'M', 'W'].includes(value)) {
            return "Gender must be 'M' or 'W'"
          }
          return null
        },
      },
      includeEvents: {
        type: 'checkbox',
        label: 'Include Events',
        default: false,
      },
      includeComps: {
        type: 'checkbox',
        label: 'Include Competitions',
        default: true,
      },
    },

    fetchData: async params => {
      const seasons = params.season
        ? withPreviousSeason(params.season)
        : getAvailableSeasons()
      const events = (await fetchEvents(seasons)).filter(
        event => event.Level === WORLD_CUP_LEVEL
      )
      const competitions = await fetchCompetitions(events, params.gender)
      const results = await fetchResults(competitions)
      return { events, competitions, results }
    },

    toEvents: toIcsEvents,
  },
  {
    // Custom validation
    validate: params => {
      if (!params.includeEvents && !params.includeComps) {
        return 'At least one of includeEvents or includeComps must be true'
      }
      return null
    },
  }
)
