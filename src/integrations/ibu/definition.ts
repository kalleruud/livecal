import { createIntegration } from '../framework/index.ts'
import { fetchCompetitions, fetchEvents, fetchResults } from './api.ts'
import { toIcsEvents, WORLD_CUP_LEVEL } from './events.ts'
import type { IBUData, IBUQueryParams } from './types.ts'

interface LoadedData extends IBUData {
  /** False when a shown season or its races could not be loaded */
  isComplete: boolean
}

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
  if (season === 'all') return [season]
  const startYear = Number(season.slice(0, 2))
  const previousStartYear = String((startYear + 99) % 100).padStart(2, '0')
  return [`${previousStartYear}${season.slice(0, 2)}`, season]
}

export default createIntegration<LoadedData, IBUQueryParams>(
  {
    id: 'ibu',
    name: 'IBU Biathlon World Cup',
    tagline: 'Races, start lists and results',
    color: '#7cc4f5',

    calendar: {
      prodId: '-//Livecal//IBU Biathlon World Cup//EN',
      name: 'IBU Biathlon World Cup',
    },

    endpoint: 'wc.ics',

    params: {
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
      includeComps: {
        type: 'checkbox',
        label: 'Races',
        description: 'Each race, with start list and results',
        default: true,
      },
      includeEvents: {
        type: 'checkbox',
        label: 'World Cup stops',
        description: 'An all-day event for each venue',
        default: false,
      },
      season: {
        type: 'text',
        label: 'Season',
        placeholder: 'e.g. 2627',
        validate: value => {
          // Keep the legacy "all" subscription and century rollover (9900).
          if (value === 'all') return null
          const end = (Number(value.slice(0, 2)) + 1) % 100
          return /^\d{4}$/.test(value) && Number(value.slice(2)) === end
            ? null
            : 'Use consecutive season years, e.g. 2627'
        },
        description: 'Leave empty for this season and the last.',
      },
    },

    isComplete: data => data.isComplete,

    fetchData: async params => {
      const shownSeasons = params.season
        ? [params.season]
        : getAvailableSeasons()
      const seasons = params.season
        ? withPreviousSeason(params.season)
        : shownSeasons
      const eventsBySeason = await fetchEvents(seasons)
      const events = seasons
        .flatMap(id => eventsBySeason.get(id) ?? [])
        .filter(event => event.Level === WORLD_CUP_LEVEL)
      const competitions = await fetchCompetitions(events, params.gender)
      const results = await fetchResults(competitions)

      const isComplete = shownSeasons.every(id => {
        const shownEvents = eventsBySeason.get(id)
        if (!params.includeComps) return shownEvents !== undefined
        return shownEvents
          ?.filter(event => event.Level === WORLD_CUP_LEVEL)
          .every(event => competitions.has(event.EventId))
      })
      return { events, competitions, results, isComplete }
    },

    toEvents: toIcsEvents,
  },
  {
    // Custom validation
    validate: params => {
      if (!params.includeEvents && !params.includeComps) {
        return 'Turn on races or World Cup stops'
      }
      return null
    },
  }
)
