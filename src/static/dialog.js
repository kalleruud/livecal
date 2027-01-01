import { h, iconButton } from './dom.js'

/** A bottom sheet on phones and a centred dialog on larger screens. */
export function openDialog(title, content, { color } = {}) {
  const dialog = h(
    'dialog',
    { 'aria-label': title },
    h(
      'div',
      { class: 'dialog-body' },
      h(
        'div',
        { class: 'dialog-head' },
        h('h3', {}, title),
        iconButton('x', 'Close', { click: () => dialog.close() })
      ),
      ...content
    )
  )
  if (color) dialog.style.setProperty('--paper', color)
  // The body covers the dialog, so only the backdrop hits the element itself
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close()
  })
  dialog.addEventListener('close', () => dialog.remove())
  document.body.append(dialog)
  dialog.showModal()
  return dialog
}
