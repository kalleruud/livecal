import { createIntegration } from '../framework/index.ts'
import { fetchPairings, fetchPlayers, fetchTournaments } from './api.ts'
import { dropCopiedPairings } from './copied-pairings.ts'
import {
  hasPersonFilter,
  matchesPlayer,
  matchesTimeControl,
  tournamentsToEvents,
} from './events.ts'
import { FEDERATIONS } from './federations.ts'
import { addFidePairings } from './fide-pairings.ts'
import type { ChessPairings, ChessParams, ChessTournament } from './types.ts'

/** Pairings are published shortly before play, so look no further ahead. */
const PAIRING_HORIZON_MS = 24 * 60 * 60 * 1000

const TIME_CONTROLS = [
  { value: 'classical', label: 'Classical' },
  { value: 'rapid', label: 'Rapid' },
  { value: 'blitz', label: 'Blitz' },
]

async function fetchPlayerOptions() {
  const labels = new Map<string, string>()
  for (const { tour } of await fetchTournaments()) {
    for (const { fideId, name, fed } of await fetchPlayers(tour.id)) {
      if (!fideId) continue
      labels.set(String(fideId), fed ? `${name} (${fed})` : name)
    }
  }
  return Array.from(labels, ([value, label]) => ({ value, label })).sort(
    (a, b) => a.label.localeCompare(b.label)
  )
}

/** Any failure rejects: a partial calendar would remove subscribers' events. */
async function fetchData(params: ChessParams): Promise<ChessTournament[]> {
  const horizon = Date.now() + PAIRING_HORIZON_MS
  const tournaments: ChessTournament[] = []

  for (const { tour, rounds } of await fetchTournaments()) {
    if (!matchesTimeControl(tour, params)) continue

    const players = await fetchPlayers(tour.id)
    if (
      hasPersonFilter(params) &&
      !players.some(player => matchesPlayer(player, params))
    ) {
      continue
    }

    const pairings = new Map<string, ChessPairings>()
    for (const round of rounds) {
      if (round.startsAt && round.startsAt <= horizon) {
        pairings.set(round.id, await fetchPairings(tour, round))
      }
    }
    // A copy of the previous round is not a real pairing, so FIDE may know more
    const published = dropCopiedPairings({ tour, rounds, players, pairings })
    tournaments.push(await addFidePairings(published))
  }

  return tournaments
}

export default createIntegration<ChessTournament[], ChessParams>(
  {
    id: 'chess',
    name: 'Chess',
    description:
      'An event is included when a nationality or a player matches. Players appear once Lichess publishes them.',
    tagline: 'Tournament rounds and games',
    color: '#ffb92e',

    calendar: {
      prodId: '-//Livecal//Chess//EN',
      name: 'Chess',
    },

    endpoint: 'calendar.ics',

    params: {
      groupBy: {
        type: 'select',
        label: 'One event per',
        default: 'round',
        description: 'Games replace the round once pairings are published.',
        options: [
          { value: 'round', label: 'Round' },
          { value: 'game', label: 'Game' },
        ],
      },
      timeControls: {
        type: 'dynamic-select',
        label: 'Time control',
        multiple: true,
        placeholder: 'Search time controls',
        options: TIME_CONTROLS,
        fetchOptions: async () => TIME_CONTROLS,
      },
      nationalities: {
        type: 'dynamic-select',
        label: 'Nationality',
        multiple: true,
        placeholder: 'Search countries',
        fetchOptions: async () =>
          Object.entries(FEDERATIONS)
            .map(([value, label]) => ({ value, label }))
            .sort((a, b) => a.label.localeCompare(b.label)),
      },
      players: {
        type: 'dynamic-select',
        label: 'Players',
        multiple: true,
        placeholder: 'Search players',
        fetchOptions: fetchPlayerOptions,
      },
    },

    fetchData,
    toEvents: tournamentsToEvents,
  },
  {
    validate: ({ timeControls }) => {
      const valid = TIME_CONTROLS.map(option => option.value)
      return timeControls?.some(value => !valid.includes(value))
        ? `Invalid value for timeControls: must be one of ${valid.join(', ')}`
        : null
    },
  }
)
