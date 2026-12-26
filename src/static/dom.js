import { icon } from './icons.js'

/** Create an element. Function props become listeners, others attributes. */
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue
    if (typeof value === 'function') node.addEventListener(name, value)
    else node.setAttribute(name, value === true ? '' : value)
  }
  node.append(
    ...children.filter(child => child !== null && child !== undefined)
  )
  return node
}

/** An icon-only button. Its label is spoken and shown as a tooltip. */
export function iconButton(name, label, props = {}) {
  const { class: extra = '', ...rest } = props
  const button = h(
    'button',
    { type: 'button', class: `icon-button ${extra}`.trim(), ...rest },
    icon(name)
  )
  setTip(button, label)
  return button
}

export function setTip(button, label) {
  button.setAttribute('aria-label', label)
  button.dataset.tip = label
}

/** Open each tooltip towards the middle of the screen, so it never overflows. */
export function placeTooltips() {
  const place = event => {
    const button = event.target.closest?.('[data-tip]')
    if (!button) return
    const { left, right } = button.getBoundingClientRect()
    const isOnLeft = (left + right) / 2 < innerWidth / 2
    button.dataset.tipSide = isOnLeft ? 'left' : 'right'
  }
  document.addEventListener('pointerover', place)
  document.addEventListener('focusin', place)
}
