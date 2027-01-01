import type {
  CategoryId,
  DisciplineId,
  IBUCompetition,
  IBUEvent,
  IBUResult,
  IBUResultsData,
} from './types.ts'

const HOUR_MS = 60 * 60 * 1000
const FALLBACK_DURATION_MS = 1.5 * HOUR_MS
const MAX_START_DELAY_MS = 6 * HOUR_MS

/** How a finished race unfolded, in milliseconds */
export interface RaceTiming {
  disciplineId: DisciplineId
  catId: CategoryId
  organizerId: string
  /** From the scheduled start to the last athlete's start */
  lastStart: number
  /** From the last start to the last finish */
  closingTime: number
}

/**
 * Parse a TotalTime string (e.g., "20:00.0", "1:07:06.2") to milliseconds.
 * Returns 0 for anything else, such as "Lapped".
 */
export function parseTotalTime(totalTime: string): number {
  const parts = totalTime.split(':')

  if (parts.length === 2) {
    // Format: MM:SS.s
    const [minutes = '', seconds = ''] = parts
    return (
      (Number.parseInt(minutes, 10) * 60 + Number.parseFloat(seconds)) * 1000
    )
  }

  if (parts.length === 3) {
    // Format: H:MM:SS.s
    const [hours = '', minutes = '', seconds = ''] = parts
    return (
      (Number.parseInt(hours, 10) * 3600 +
        Number.parseInt(minutes, 10) * 60 +
        Number.parseFloat(seconds)) *
      1000
    )
  }

  return 0
}

/** Results are in, official or not */
export function isFinished(competition: IBUCompetition): boolean {
  return competition.StatusId >= 10
}

/** Athletes start one by one and are timed from their own start */
function isIntervalRace(disciplineId: DisciplineId): boolean {
  return ['SP', 'IN', 'SI'].includes(disciplineId)
}

function average(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

/**
 * Get each result's start, relative to the scheduled start of the competition.
 * Returns an empty map when the start times of an interval race are unknown.
 */
function getStartOffsets(
  competition: IBUCompetition,
  results: IBUResult[]
): Map<IBUResult, number> {
  // Total times in other races count from the first start, not the athlete's own
  if (!isIntervalRace(competition.DisciplineId)) {
    return new Map(results.map(result => [result, 0]))
  }

  const starts = results
    .map(result => [result, Date.parse(result.StartTime ?? '')] as const)
    .filter(([, start]) => !Number.isNaN(start))
  if (starts.length === 0) return new Map()

  // Some older races have the wrong date or time zone. The gaps between
  // athletes are still correct, so count from the first athlete instead.
  const scheduledStart = Date.parse(competition.StartTime)
  const firstStart = Math.min(...starts.map(([, start]) => start))
  const delay = firstStart - scheduledStart
  const origin =
    delay >= 0 && delay <= MAX_START_DELAY_MS ? scheduledStart : firstStart

  return new Map(starts.map(([result, start]) => [result, start - origin]))
}

/** Measure a race from its results. Returns null if nobody has a finish time. */
function measureRace(
  competition: IBUCompetition,
  results: IBUResult[]
): Pick<RaceTiming, 'lastStart' | 'closingTime'> | null {
  const offsets = getStartOffsets(competition, results)
  const finishes = [...offsets].flatMap(([result, start]) => {
    const totalTime = parseTotalTime(result.TotalTime ?? '')
    return totalTime > 0 ? [start + totalTime] : []
  })
  if (finishes.length === 0) return null

  const lastStart = Math.max(...offsets.values())
  return { lastStart, closingTime: Math.max(...finishes) - lastStart }
}

/** Measure all finished races, to estimate the ones that are not. */
export function getRaceHistory(
  events: IBUEvent[],
  competitions: Map<string, IBUCompetition[]>,
  results: Map<string, IBUResultsData>
): RaceTiming[] {
  return events.flatMap(event =>
    (competitions.get(event.EventId) ?? []).flatMap(competition => {
      const resultsData = results.get(competition.RaceId)
      if (!isFinished(competition) || !resultsData) return []

      const timing = measureRace(competition, resultsData.results)
      if (!timing) return []

      return [
        {
          disciplineId: competition.DisciplineId,
          catId: competition.catId,
          organizerId: event.OrganizerId,
          ...timing,
        },
      ]
    })
  )
}

/**
 * Get the time from the scheduled start to the last finish in milliseconds.
 *
 * - Finished race: the actual last finish.
 * - Otherwise: the last start plus the average closing time of similar races.
 *   Without a start list, the last start is the average of the same races.
 * - Without similar races: 90 minutes.
 *
 * Similar races have the same discipline and category. Races at the same
 * location are preferred.
 */
export function estimateDuration(
  competition: IBUCompetition,
  organizerId: string,
  results: IBUResult[],
  history: RaceTiming[]
): number {
  if (isFinished(competition)) {
    const timing = measureRace(competition, results)
    if (timing) return timing.lastStart + timing.closingTime
  }

  const anywhere = history.filter(
    race =>
      race.disciplineId === competition.DisciplineId &&
      race.catId === competition.catId
  )
  const sameLocation = anywhere.filter(race => race.organizerId === organizerId)
  const similar = sameLocation.length > 0 ? sameLocation : anywhere
  if (similar.length === 0) return FALLBACK_DURATION_MS

  const starts = [...getStartOffsets(competition, results).values()]
  const lastStart =
    starts.length > 0
      ? Math.max(...starts)
      : average(similar.map(race => race.lastStart))
  return lastStart + average(similar.map(race => race.closingTime))
}
