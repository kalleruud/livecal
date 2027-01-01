import { h, iconButton, setTip } from './dom.js'
import { icon } from './icons.js'
import { load, save } from './storage.js'

const THEMES = [
  { value: 'system', label: 'System', icon: 'monitor' },
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
]

export function findTheme(value) {
  return THEMES.find(theme => theme.value === value) ?? THEMES[0]
}

/** theme-init.js applies the saved theme before first paint in the same way. */
function applyTheme({ value }) {
  const root = document.documentElement
  if (value === 'system') delete root.dataset.theme
  else root.dataset.theme = value

  const background = getComputedStyle(document.body).backgroundColor
  document.querySelector('meta[name=theme-color]').content = background
}

export function createThemeMenu() {
  let current = findTheme(load('theme'))

  const button = iconButton(current.icon, '', {
    class: 'plain',
    'aria-haspopup': 'menu',
    'aria-expanded': 'false',
    'aria-controls': 'theme-menu',
    click: () => (menu.hidden ? open() : close()),
  })
  const items = THEMES.map(theme =>
    h(
      'button',
      {
        type: 'button',
        role: 'menuitemradio',
        tabindex: '-1',
        click: () => {
          select(theme)
          close()
          button.focus()
        },
      },
      icon(theme.icon),
      theme.label
    )
  )
  const menu = h(
    'div',
    { id: 'theme-menu', class: 'menu', role: 'menu', 'aria-label': 'Theme' },
    ...items
  )
  menu.hidden = true
  const root = h(
    'div',
    { class: 'menu-root', keydown: onKeydown },
    button,
    menu
  )

  function open() {
    menu.hidden = false
    button.setAttribute('aria-expanded', 'true')
    items[THEMES.indexOf(current)].focus()
  }

  function close() {
    menu.hidden = true
    button.setAttribute('aria-expanded', 'false')
  }

  function select(theme) {
    current = theme
    save('theme', theme.value)
    show()
  }

  function show() {
    button.replaceChildren(icon(current.icon))
    setTip(button, `Theme: ${current.label}`)
    items.forEach((item, index) =>
      item.setAttribute('aria-checked', String(THEMES[index] === current))
    )
    applyTheme(current)
  }

  function onKeydown(event) {
    if (menu.hidden) {
      if (event.key !== 'ArrowDown') return
      event.preventDefault()
      open()
      return
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (step) {
      event.preventDefault()
      const index = items.indexOf(document.activeElement)
      items[(index + step + items.length) % items.length].focus()
    } else if (event.key === 'Escape') {
      close()
      button.focus()
    }
  }

  root.addEventListener('focusout', event => {
    if (event.relatedTarget && !root.contains(event.relatedTarget)) close()
  })
  document.addEventListener('pointerdown', event => {
    if (!root.contains(event.target)) close()
  })
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', show)

  show()
  return root
}
