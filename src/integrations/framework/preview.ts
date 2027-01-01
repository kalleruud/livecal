import type { IcsEvent } from 'ts-ics'

const PREVIEW_SIZE = 20
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

export interface PreviewEvent {
  /** ISO date-time, or a plain date (YYYY-MM-DD) for all-day events */
  start: string
  /** Same format as `start`. All-day ends are exclusive, as in ICS. */
  end: string
  allDay: boolean
  title: string
  location?: string
}

export interface CalendarPreview {
  /** False when every event is over */
  upcoming: boolean
  /** The next events, or only the last one when none remain */
  events: PreviewEvent[]
}

/** The date that ends up in the ICS file, which is the UTC date */
function toDate(time: Date | number): string {
  return new Date(time).toISOString().slice(0, 10)
}

function toPreviewEvent({
  start,
  end,
  summary,
  location,
}: IcsEvent): PreviewEvent {
  const details = { title: summary?.value ?? '', location: location?.value }
  if (start.type !== 'DATE') {
    return {
      start: start.date.toISOString(),
      end: (end ?? start).date.toISOString(),
      allDay: false,
      ...details,
    }
  }
  const first = toDate(start.date)
  const dayAfter = toDate(Date.parse(first) + DAY_MS)
  const last = end ? toDate(end.date) : dayAfter
  return {
    start: first,
    end: last > dayAfter ? last : dayAfter,
    allDay: true,
    ...details,
  }
}

/** All-day events end at local midnight, first at UTC+14 and last at UTC-12. */
function hasEnded({ end, allDay }: PreviewEvent, now: Date) {
  const sinceEnd = now.getTime() - Date.parse(end)
  return {
    somewhere: sinceEnd >= (allDay ? -14 * HOUR_MS : 0),
    everywhere: sinceEnd >= (allDay ? 12 * HOUR_MS : 0),
  }
}

/** Pick the events that show what a subscriber will see next. */
export function createPreview(events: IcsEvent[], now: Date): CalendarPreview {
  const sorted = events
    .map(toPreviewEvent)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))

  // The page hides events that are over where the user is. Those must not use
  // up the limit, or they could push out the events that come next.
  let room = PREVIEW_SIZE
  const next = sorted.filter(event => {
    const ended = hasEnded(event, now)
    return !ended.everywhere && (ended.somewhere || room-- > 0)
  })
  return next.length > 0
    ? { upcoming: true, events: next }
    : { upcoming: false, events: sorted.slice(-1) }
}
