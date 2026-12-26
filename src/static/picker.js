import { openDialog } from './dialog.js'
import { h } from './dom.js'
import { icon } from './icons.js'
import {
  buildOptionsUrl,
  getNextOptionIndex,
  resolveActiveOptionIndex,
} from './multi-select.js'

const LIST_ID = 'picker-options'

async function fetchOptions(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Failed to fetch options')
  const { options } = await response.json()
  return options
}

/** Search and toggle a multi-select's options. Every toggle applies at once. */
export async function openPicker({
  param,
  dependencyValue,
  color,
  getSelected,
  onToggle,
}) {
  let options = null
  let matches = []
  let active = -1

  const search = h('input', {
    type: 'search',
    class: 'input',
    placeholder: param.placeholder ?? `Search ${param.label.toLowerCase()}`,
    role: 'combobox',
    'aria-label': `Search ${param.label.toLowerCase()}`,
    'aria-autocomplete': 'list',
    'aria-expanded': 'true',
    'aria-controls': LIST_ID,
    input: () => {
      active = 0
      render()
      list.scrollTop = 0
    },
    keydown: onKeydown,
  })
  const list = h('div', {
    id: LIST_ID,
    class: 'options',
    role: 'listbox',
    'aria-label': param.label,
    'aria-multiselectable': 'true',
  })
  const status = h('p', { class: 'status', role: 'status' })
  const dialog = openDialog(param.label, [search, status, list], { color })
  search.focus()

  function render() {
    if (!options) return
    const term = search.value.trim().toLowerCase()
    matches = options.filter(({ label }) => label.toLowerCase().includes(term))
    const selected = new Set(getSelected().map(item => item.value))

    list.replaceChildren(
      ...matches.map((option, index) =>
        h(
          'div',
          {
            id: `${LIST_ID}-${index}`,
            class: 'option',
            role: 'option',
            'aria-selected': String(selected.has(option.value)),
            click: () => toggle(option),
          },
          h('span', { class: 'box' }, icon('check')),
          option.label
        )
      )
    )
    status.textContent =
      matches.length > 0 ? '' : 'No match. Try a shorter search.'
    markActive()
  }

  function markActive() {
    list.querySelector('.active')?.classList.remove('active')
    const option = list.children[active]
    if (!option) {
      search.removeAttribute('aria-activedescendant')
      return
    }
    option.classList.add('active')
    search.setAttribute('aria-activedescendant', option.id)
  }

  /** Clears the search, but keeps the toggled option where the user sees it. */
  function toggle(option) {
    const { scrollTop } = list
    const hadSearch = search.value !== ''
    onToggle(option)
    search.value = ''
    active = resolveActiveOptionIndex(options, active, false, option.value)
    render()
    if (hadSearch) list.children[active]?.scrollIntoView({ block: 'center' })
    else list.scrollTop = scrollTop
  }

  function onKeydown(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      active = getNextOptionIndex(active, matches.length, step)
      markActive()
      list.children[active]?.scrollIntoView({ block: 'nearest' })
    } else if (event.key === 'Enter' && matches[active]) {
      event.preventDefault()
      toggle(matches[active])
    }
  }

  status.textContent = 'Loading. The first time can take up to a minute.'
  try {
    options = await fetchOptions(buildOptionsUrl(param, dependencyValue))
  } catch {
    status.textContent = navigator.onLine
      ? 'The list couldn’t be loaded. Close it and try again.'
      : 'You’re offline, and this list isn’t saved yet.'
    return
  }
  if (dialog.open) render()
}
