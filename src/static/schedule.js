/** All-day events are plain dates. Parse them as local, not UTC, midnight. */
export function parseTime(text) {
  return new Date(text.length === 10 ? `${text}T00:00` : text)
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

/** Saved previews age, and all-day events end at midnight where the user is. */
export function dropFinished(events, now) {
  return events.filter(event => parseTime(event.end) > now)
}

/** Events under way belong to today, whenever they started. */
export function groupByDay(events, now) {
  const days = new Map()
  for (const event of events) {
    const start = parseTime(event.start)
    const day = startOfDay(start < now ? now : start)
    const key = day.getTime()
    if (!days.has(key)) days.set(key, { day, events: [] })
    days.get(key).events.push(event)
  }
  return [...days.values()].sort((a, b) => a.day - b.day)
}

export function describeTime(event, now) {
  if (event.allDay) return 'All day'
  const start = parseTime(event.start)
  if (start < now) return 'Now'
  return start.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function describeDistance(day, now) {
  // Rounding absorbs the hour lost or gained when the clocks change
  const days = Math.round((day - startOfDay(now)) / (24 * 60 * 60 * 1000))
  if (days === 0) return 'Today'
  if (days === 1) return 'Tomorrow'
  return `In ${days} days`
}
