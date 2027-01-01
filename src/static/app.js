import { copyText } from './clipboard.js'
import { createControls } from './controls.js'
import { h, iconButton, placeTooltips, setTip } from './dom.js'
import { buildQuery, clearDependents, restoreFilters } from './filters.js'
import { icon } from './icons.js'
import { createInstallButton } from './install.js'
import { buildHttpCalendarUrl } from './multi-select.js'
import { failedPage, invalidPage, loadingPage, schedulePage } from './pad.js'
import { load, save } from './storage.js'
import { createThemeMenu } from './theme.js'

const TYPING_PAUSE_MS = 400
const SLOW_LOAD_MS = 800
const STALE_AFTER_MS = 10 * 60 * 1000

const calendars = JSON.parse(document.getElementById('calendars').textContent)
/** From this width the calendar list and an open calendar share the screen */
const wideScreen = matchMedia('(min-width: 760px)')

const find = id => document.getElementById(id)
const page = find('page')
const note = find('note')
const main = find('main')

let current = null
let filters = {}
let previewRequest = null
let previewTimer
let loadedAt = 0

const addLink = h(
  'a',
  { class: 'primary' },
  icon('calendar-plus'),
  'Add to calendar'
)
const copyButton = iconButton('copy', 'Copy link', {
  class: 'copy tip-above',
  click: copyLink,
})
let copyReset

function calendarQuery() {
  return buildQuery(current.params, filters)
}

function calendarUrl() {
  return buildHttpCalendarUrl(location.origin, current.path + calendarQuery())
}

async function copyLink() {
  const copied = await copyText(calendarUrl())
  copyButton.replaceChildren(icon(copied ? 'check' : 'x'))
  setTip(copyButton, copied ? 'Link copied' : 'Copy failed')
  copyButton.classList.add('tip-open')
  find('announcer').textContent = copyButton.dataset.tip
  clearTimeout(copyReset)
  copyReset = setTimeout(() => {
    copyButton.replaceChildren(icon('copy'))
    setTip(copyButton, 'Copy link')
    copyButton.classList.remove('tip-open')
    find('announcer').textContent = ''
  }, 1500)
}

function showLinks(isValid = true) {
  const url = calendarUrl()
  find('url').textContent = url
  copyButton.disabled = !isValid
  if (isValid) {
    addLink.href = url.replace(/^https?:/, 'webcal:')
    addLink.removeAttribute('aria-disabled')
  } else {
    addLink.removeAttribute('href')
    addLink.setAttribute('aria-disabled', 'true')
  }
}

function showPad(content) {
  find('pad').replaceChildren(...content)
}

function showSavedNote(savedAt) {
  note.hidden = !savedAt
  if (!savedAt) return
  const time = new Date(savedAt).toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
  const reason = navigator.onLine
    ? 'Livecal can’t be reached.'
    : 'You’re offline.'
  note.replaceChildren(
    icon('wifi-off'),
    h('span', {}, `${reason} These events were saved ${time}.`)
  )
}

/** An answer for the previous filters must not appear beside the new ones. */
function cancelPreview() {
  clearTimeout(previewTimer)
  previewRequest?.abort()
}

async function loadPreview() {
  cancelPreview()
  const request = new AbortController()
  previewRequest = request

  const pad = find('pad')
  pad.setAttribute('aria-busy', 'true')
  // Aborting must also stop the timer, or it covers the next answer
  request.signal.addEventListener('abort', () => clearTimeout(slowLoad))
  const slowLoad = setTimeout(
    () => showPad(loadingPage()),
    pad.childElementCount > 0 ? SLOW_LOAD_MS : 0
  )

  let content
  let isValid = true
  let savedAt = null
  try {
    const response = await fetch(current.previewPath + calendarQuery(), {
      signal: request.signal,
    })
    if (response.ok) {
      savedAt = response.headers.get('X-Saved-At')
      content = schedulePage(await response.json(), {
        isSaved: savedAt !== null,
      })
    } else if (response.status === 400) {
      content = invalidPage(await response.text())
      isValid = false
    } else {
      content = failedPage(loadPreview)
    }
  } catch {
    content = failedPage(loadPreview)
  }

  if (request.signal.aborted) return
  clearTimeout(slowLoad)
  loadedAt = Date.now()
  pad.removeAttribute('aria-busy')
  showPad(content)
  showLinks(isValid)
  showSavedNote(savedAt)
}

function changeFilter(name, value) {
  cancelPreview()
  filters = clearDependents(current.params, { ...filters, [name]: value }, name)
  save(`filters:${current.id}`, filters)
  for (const field of find('filters').children) {
    field.dispatchEvent(new Event('refresh'))
  }
  showLinks()

  const isTyping = current.params.find(p => p.name === name).type === 'text'
  previewTimer = setTimeout(loadPreview, isTyping ? TYPING_PAUSE_MS : 0)
}

function openCalendar(calendar) {
  if (calendar === current) return
  current = calendar
  filters = restoreFilters(calendar.params, load(`filters:${calendar.id}`))
  save('last', calendar.id)

  page.style.setProperty('--paper', calendar.color)
  find('title').textContent = calendar.name
  find('pad').replaceChildren()
  find('filters').replaceChildren(
    ...createControls({
      params: calendar.params,
      color: calendar.color,
      getFilters: () => filters,
      onChange: changeFilter,
    }),
    ...(calendar.description
      ? [h('p', { class: 'description' }, calendar.description)]
      : [])
  )
  showLinks()
  showSavedNote(null)
  loadPreview()
}

/** The hash names the open calendar. Without one, phones show the list. */
function route() {
  const findCalendar = wanted => calendars.find(({ id }) => id === wanted)
  let shown = findCalendar(location.hash.slice(1))
  if (!shown && wideScreen.matches) {
    shown = current ?? findCalendar(load('last')) ?? calendars[0]
    // Name it in the history too, so that Back returns to this calendar
    history.replaceState(null, '', `#${shown.id}`)
  }
  page.dataset.view = shown ? 'calendar' : 'list'
  if (shown) openCalendar(shown)

  document.title = shown ? `${shown.name} – Livecal` : 'Livecal'
  for (const link of find('calendar-list').children) {
    if (link.hash === `#${shown?.id}`) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
}

function onNavigate() {
  route()
  if (wideScreen.matches) return
  scrollTo(0, 0)
  // Tell screen readers that the view changed, without a visible jump
  if (page.dataset.view === 'calendar') find('title').focus()
}

function sheetLink({ id, name, tagline, color }) {
  const link = h(
    'a',
    { class: 'sheet', href: `#${id}` },
    h('strong', {}, name),
    tagline ? h('span', {}, tagline) : null
  )
  link.style.setProperty('--paper', color)
  return link
}

function registerServiceWorker() {
  const worker = navigator.serviceWorker
  if (!worker) return
  if (!worker.controller) {
    // The first preview loaded before the worker could save it for offline use
    worker.addEventListener(
      'controllerchange',
      () => current && fetch(current.previewPath + calendarQuery()),
      { once: true }
    )
  }
  worker.register('/sw.js').catch(error => {
    console.warn('Livecal will not work offline:', error)
  })
}

find('filters').addEventListener('submit', event => event.preventDefault())
find('header-actions').append(createInstallButton(), createThemeMenu())
find('calendar-list').append(...calendars.map(sheetLink))
find('back').append(icon('arrow-left'))
find('actions').prepend(addLink, copyButton)
main.hidden = false
placeTooltips()

addEventListener('hashchange', onNavigate)
wideScreen.addEventListener('change', route)
addEventListener('online', () => current && loadPreview())
document.addEventListener('visibilitychange', () => {
  const isStale = Date.now() - loadedAt > STALE_AFTER_MS
  if (!document.hidden && current && isStale) loadPreview()
})

route()
registerServiceWorker()
