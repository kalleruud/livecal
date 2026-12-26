import { h, iconButton } from './dom.js'
import { icon } from './icons.js'
import { openDialog } from './dialog.js'

/** Only Safari on iPhone and iPad has this property, and no install prompt. */
function needsManualInstall() {
  return navigator.standalone === false
}

function showHomeScreenSteps() {
  openDialog('Install Livecal', [
    h(
      'ol',
      { class: 'steps' },
      h('li', {}, 'Tap Share ', icon('share'), ' in the browser.'),
      h('li', {}, 'Choose “Add to Home Screen”.'),
      h('li', {}, 'Tap “Add”.')
    ),
  ])
}

/** Hidden until the browser says that the app can be installed. */
export function createInstallButton() {
  let prompt = null
  const button = iconButton('download', 'Install app', {
    class: 'plain',
    click: async () => {
      if (!prompt) return showHomeScreenSteps()
      const { outcome } = await prompt.prompt()
      // A prompt works once. The browser sends a new one if it was dismissed.
      prompt = null
      if (outcome === 'accepted' || !needsManualInstall()) button.hidden = true
    },
  })
  button.hidden = !needsManualInstall()

  addEventListener('beforeinstallprompt', event => {
    event.preventDefault()
    prompt = event
    button.hidden = false
  })
  addEventListener('appinstalled', () => {
    button.hidden = true
  })
  return button
}
