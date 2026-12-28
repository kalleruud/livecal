import type { ChessRound, ChessTour, TimeControl } from './types.ts'

const MINUTE = 60 * 1000

/**
 * Typical lengths, as a share of the time that both clocks give over 60 moves.
 * Medians of about 4,000 games in 100 rounds on Lichess. A round lasts as long
 * as its longest game. `minutes` per player is for unknown clocks.
 */
const TYPICAL: Record<
  TimeControl,
  { minutes: number; game: number; round: number }
> = {
  classical: { minutes: 120, game: 0.75, round: 1.07 },
  rapid: { minutes: 25, game: 0.88, round: 1.24 },
  blitz: { minutes: 5, game: 0.8, round: 1.1 },
}

const HOURS =
  /(\d+(?:[.,]\d+)?)(?::(\d{2}))?\s*h(?:ours?|rs?)?(?:\s*(\d+)(?:\s*m(?:in\w*)?)?)?\b/gi

/** A second clock after the main one, such as "15+10, tiebreak 3+2" */
const TIEBREAK = /(?<=\d.*)\b(?:tie[-\s]?break|play-?off|armageddon).*$/i

/** Drop move counts and tiebreaks, and turn hours, such as "1h30" or "1.5 hours", into minutes */
function normalize(text: string): string {
  return text
    .replace(TIEBREAK, '')
    .replace(/\d+\s*moves/gi, '')
    .replace(/(\d+)\s*½/g, '$1.5')
    .replace(/\d+\s*\/(?=\s*\d+\s*h)/gi, '')
    .replace(HOURS, (_, hours, clockMinutes, minutes) => {
      const total =
        Number(hours.replace(',', '.')) * 60 +
        Number(clockMinutes ?? minutes ?? 0)
      return `${total} min`
    })
}

export interface Clock {
  /** Per player, without increments */
  minutes: number
  /** The parts of `minutes` that are added after move 40, 60 and so on */
  laterMinutes?: number[]
  /** Seconds per move */
  increment: number
  /** The first move with an increment, if not the first one */
  incrementFrom?: number
}

export function parseClock(rawText: string): Clock | undefined {
  const text = normalize(rawText)
  const base = text.match(/^\D*(\d+)/)?.[1]
  if (!base) return undefined

  const extraPeriods = [
    ...text.matchAll(
      /(?:\+|f\.b\.|followed by)\s*(\d+)\s*(?:min|m\b|['’′](?!['’′]))/gi
    ),
  ].map(match => Number(match[1]))
  // A period can have its own "from move", but increments come last
  const incrementFrom = [...text.matchAll(/from move (\d+)/gi)].at(-1)?.[1]

  const increment =
    text.match(/(?:\+|with)\s*(\d+)\s*(?:se[ck]|s\b|["”″])/i)?.[1] ??
    text.match(/\+\s*(\d+)\b(?!\s*(?:min|m\b|['’′](?!['’′])))/i)?.[1] ??
    0

  return {
    minutes: extraPeriods.reduce((sum, part) => sum + part, Number(base)),
    laterMinutes: extraPeriods.length > 0 ? extraPeriods : undefined,
    increment: Number(increment),
    incrementFrom: incrementFrom ? Number(incrementFrom) : undefined,
  }
}

/**
 * Thinking time per player in minutes over 60 moves, which is how FIDE
 * compares time controls: base time plus one minute per increment second.
 */
function parseMinutesPerPlayer(text: string): number | undefined {
  const clock = parseClock(text)
  return clock && clock.minutes + clock.increment
}

function findKeywords(text: string): TimeControl[] {
  const found: TimeControl[] = []
  if (/\b(classical|standard)\b/i.test(text)) found.push('classical')
  if (/\brapid\b/i.test(text)) found.push('rapid')
  if (/\bblitz\b/i.test(text)) found.push('blitz')
  return found
}

/**
 * Classify a tournament with the FIDE limits. The Lichess `fideTC` label is the
 * last resort because it is often wrong. Returns several values when the
 * source only says something like "Rapid & Blitz".
 */
export function getTimeControls(tour: ChessTour): TimeControl[] {
  const text = tour.info?.tc ?? ''

  const stated = findKeywords(text)
  if (stated.length > 0) return stated

  const minutes = parseMinutesPerPlayer(text)
  if (minutes !== undefined) {
    if (minutes >= 60) return ['classical']
    return minutes > 10 ? ['rapid'] : ['blitz']
  }

  // "World Rapid & Blitz | Rapid | Women": the last matching part is the most specific
  for (const part of tour.name.split('|').reverse()) {
    const keywords = findKeywords(part)
    if (keywords.length > 0) return keywords
  }

  const label = tour.info?.fideTC
  return [!label || label === 'standard' ? 'classical' : label]
}

/** Tiebreaks are faster than the time control of the tournament. */
export function isTiebreak({ name }: Pick<ChessRound, 'name'>): boolean {
  return /tie[-\s]?break|armageddon|sudden death/i.test(name)
}

/**
 * Estimate the length of a typical game, or of a round with many games.
 * Without a round, tiebreaks are not considered.
 */
export function estimateDuration(
  tour: ChessTour,
  kind: 'game' | 'round',
  round?: Pick<ChessRound, 'name'>
): number {
  const stated = parseMinutesPerPlayer(tour.info?.tc ?? '')
  const estimates = getTimeControls(tour).map(control => {
    const typical = TYPICAL[control]
    return 2 * (stated ?? typical.minutes) * typical[kind]
  })
  const { rapid } = TYPICAL
  const longest =
    round && isTiebreak(round) ? 2 * rapid.minutes * rapid[kind] : Infinity
  const minutes = Math.min(Math.max(...estimates), longest)
  return Math.ceil(minutes / 5) * 5 * MINUTE
}
