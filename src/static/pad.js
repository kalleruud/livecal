import { h, iconButton } from './dom.js'
import {
  describeDistance,
  describeTime,
  dropFinished,
  groupByDay,
  parseTime,
} from './schedule.js'

const LATER_DAYS = 4
const EVENTS_PER_DAY = 4

function formatDay(day, options) {
  return day.toLocaleDateString('en-GB', options)
}

function eventRow(event, now, showLocation) {
  return h(
    'li',
    { class: 'event' },
    h('span', { class: 'time' }, describeTime(event, now)),
    h(
      'div',
      {},
      h('strong', {}, event.title),
      showLocation && event.location ? h('small', {}, event.location) : null
    )
  )
}

function eventList(events, now, showLocation) {
  const hidden = events.length - EVENTS_PER_DAY
  return h(
    'ul',
    {},
    ...events
      .slice(0, EVENTS_PER_DAY)
      .map(event => eventRow(event, now, showLocation)),
    hidden > 0 ? h('li', { class: 'more' }, `and ${hidden} more`) : null
  )
}

function nextDay({ day, events }, now) {
  return h(
    'section',
    { class: 'next-day' },
    h('span', { class: 'numeral', 'aria-hidden': 'true' }, day.getDate()),
    h(
      'h3',
      {},
      h('span', { class: 'sr-only' }, `${day.getDate()} `),
      formatDay(day, { weekday: 'long' }),
      h('br'),
      formatDay(day, { month: 'long' }),
      h('small', {}, describeDistance(day, now))
    ),
    eventList(events, now, true)
  )
}

function laterDay({ day, events }, now) {
  return h(
    'section',
    { class: 'later-day' },
    h(
      'h4',
      {},
      day.getDate(),
      h(
        'small',
        {},
        `${formatDay(day, { weekday: 'short' })} ${formatDay(day, { month: 'short' })}`
      )
    ),
    eventList(events, now, false)
  )
}

function message(title, text, ...extra) {
  return h(
    'div',
    { class: 'message', role: 'status' },
    h('h3', {}, title),
    h('p', {}, text),
    ...extra
  )
}

export function schedulePage(
  { upcoming, events },
  { isSaved = false, now = new Date() } = {}
) {
  if (events.length === 0) {
    return [
      message(
        'Nothing here yet',
        'No events match right now. Remove a filter, or wait for new events to be published.'
      ),
    ]
  }
  const next = dropFinished(events, now)
  if (next.length === 0) {
    const last = events.at(-1)
    const date = formatDay(parseTime(last.start), { dateStyle: 'long' })
    return [
      message(
        'Nothing coming up',
        upcoming && isSaved
          ? `The last saved event was ${last.title} on ${date}. Connect to see what comes next.`
          : `The last event was ${last.title} on ${date}. A calendar you add now fills in when new events are published.`
      ),
    ]
  }
  const [first, ...later] = groupByDay(next, now)
  return [
    nextDay(first, now),
    later.length > 0
      ? h(
          'div',
          { class: 'later-days' },
          ...later.slice(0, LATER_DAYS).map(day => laterDay(day, now))
        )
      : null,
  ].filter(Boolean)
}

export function loadingPage() {
  return [
    message(
      'Getting events',
      'The first time can take up to a minute. You can add the calendar without waiting.',
      h('div', { class: 'progress' }, h('span'))
    ),
  ]
}

export function invalidPage(reason) {
  return [message('Check the filters', `${reason}.`)]
}

export function failedPage(onRetry) {
  return [
    message(
      navigator.onLine ? 'Events couldn’t be loaded' : 'You’re offline',
      navigator.onLine
        ? 'The calendar’s source may be down. Your filters are kept.'
        : 'These filters aren’t saved yet. Connect to see their events.',
      iconButton('rotate-cw', 'Try again', { click: onRetry })
    ),
  ]
}
