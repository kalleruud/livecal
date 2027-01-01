import { createIntegration } from '../framework/index.ts'
import {
  fetchPairings,
  fetchPlayers,
  fetchTournaments,
  isWorldRapidBlitz,
} from './api.ts'
import {
  matchesPlayer,
  matchesTimeControl,
  tournamentsToEvents,
} from './events.ts'
import { FEDERATIONS } from './federations.ts'
import { addFidePairings } from './fide-pairings.ts'
import { withHistory } from './history.ts'
import { fetchMissed } from './recovery.ts'
import type {
  ChessPairings,
  ChessParams,
  ChessPlayer,
  ChessTournament,
  ChessTourWithRounds,
} from './types.ts'

/** Pairings are published shortly before play, so look no further ahead. */
const PAIRING_HORIZON_MS = 24 * 60 * 60 * 1000

/** The championships have no classical games. */
const TIME_CONTROLS = [
  { value: 'rapid', label: 'Rapid' },
  { value: 'blitz', label: 'Blitz' },
]

async function fetchActive(): Promise<ChessTourWithRounds[]> {
  const listed = await fetchTournaments()
  return [...listed, ...(await fetchMissed(listed))]
}

async function fetchPlayerOptions() {
  const active = await fetchActive()
  const activeIds = active.map(({ tour }) => tour.id)
  // Between championships, offer the players of the last one
  const players = withHistory([], activeIds, new Map())
    .filter(({ tour }) => isWorldRapidBlitz(tour))
    .flatMap(tournament => tournament.players)
  for (const id of activeIds) players.push(...(await fetchPlayers(id)))

  const labels = new Map<string, string>()
  for (const { fideId, name, fed } of players) {
    if (!fideId) continue
    labels.set(String(fideId), fed ? `${name} (${fed})` : name)
  }
  return Array.from(labels, ([value, label]) => ({ value, label })).sort(
    (a, b) => a.label.localeCompare(b.label)
  )
}

/** Any failure rejects: a partial calendar would remove subscribers' events. */
async function fetchData(params: ChessParams): Promise<ChessTournament[]> {
  const horizon = Date.now() + PAIRING_HORIZON_MS
  const tournaments: ChessTournament[] = []
  const active = await fetchActive()
  const skipped = new Map<string, ChessPlayer[]>()
  // Rounds are published before the contestants, so keep those without any.
  const matchesRoster = (players: ChessPlayer[]) =>
    players.length === 0 ||
    players.some(player => matchesPlayer(player, params))

  for (const { tour, rounds } of active) {
    if (!matchesTimeControl(tour, params)) continue

    const players = await fetchPlayers(tour.id)
    if (!matchesRoster(players)) {
      skipped.set(tour.id, players)
      continue
    }

    const pairings = new Map<string, ChessPairings>()
    for (const round of rounds) {
      if (round.startsAt && round.startsAt <= horizon) {
        pairings.set(round.id, await fetchPairings(tour, round))
      }
    }
    tournaments.push(await addFidePairings({ tour, rounds, players, pairings }))
  }

  // The history can hold other tournaments, saved by earlier versions
  return withHistory(
    tournaments,
    active.map(({ tour }) => tour.id),
    skipped
  ).filter(
    ({ tour, players }) => isWorldRapidBlitz(tour) && matchesRoster(players)
  )
}

export default createIntegration<ChessTournament[], ChessParams>(
  {
    id: 'chess',
    name: 'Chess',
    description:
      'An event is included when a nationality or a player matches. Rounds are always included until Lichess publishes the players.',
    tagline: 'FIDE World Rapid & Blitz Championships',
    color: '#ffb92e',

    calendar: {
      prodId: '-//Livecal//Chess//EN',
      name: 'Chess',
    },

    endpoint: 'calendar.ics',

    params: {
      showGames: {
        type: 'checkbox',
        label: 'Show individual games',
        default: false,
        description: 'Games replace their round as soon as they are announced.',
        legacyQuery: { name: 'groupBy', value: 'game' },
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
      // Existing subscriptions can still ask for classical
      const accepted = [...valid, 'classical']
      return timeControls?.some(value => !accepted.includes(value))
        ? `Invalid value for timeControls: must be one of ${valid.join(', ')}`
        : null
    },
  }
)
