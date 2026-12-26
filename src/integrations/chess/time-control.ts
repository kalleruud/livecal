import type { ChessTour, TimeControl } from './types.ts'

const MINUTE = 60 * 1000

const DEFAULT_DURATION: Record<TimeControl, number> = {
  classical: 4 * 60 * MINUTE,
  rapid: 60 * MINUTE,
  blitz: 20 * MINUTE,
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

/** Minutes per player without increments, and the increment in seconds */
export function parseClock(
  rawText: string
): { minutes: number; increment: number } | undefined {
  const text = normalize(rawText)
  const base = text.match(/^\D*(\d+)/)?.[1]
  if (!base) return undefined

  const extraPeriods = [
    ...text.matchAll(/\+\s*(\d+)\s*(?:min|m\b|['’′](?!['’′]))/gi),
  ].reduce((sum, match) => sum + Number(match[1]), 0)

  const increment =
    text.match(/(?:\+|with)\s*(\d+)\s*(?:se[ck]|s\b|["”″])/i)?.[1] ??
    text.match(/\+\s*(\d+)\b(?!\s*(?:min|m\b|['’′](?!['’′])))/i)?.[1] ??
    0

  return { minutes: Number(base) + extraPeriods, increment: Number(increment) }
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

/** Estimate how long a round lasts when both players use all their time. */
export function estimateRoundDuration(tour: ChessTour): number {
  const minutes = parseMinutesPerPlayer(tour.info?.tc ?? '')
  if (minutes !== undefined) return 2 * minutes * MINUTE

  return Math.max(
    ...getTimeControls(tour).map(control => DEFAULT_DURATION[control])
  )
}
