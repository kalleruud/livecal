import type { RegisteredIntegration } from '../integrations/framework/index.ts'
import { STATIC_PATHS, loadTemplate, revalidated } from './static.ts'

const NAVY = '#16203a'
const DEFAULT_COLOR = '#c5d2ea'

/** Everything the page needs to know about a calendar */
function describeCalendar(integration: RegisteredIntegration) {
  const { id, name, tagline, description, color, paramMetadata } = integration
  return {
    id,
    name,
    tagline,
    description,
    color: color ?? DEFAULT_COLOR,
    path: integration.calendarPath,
    previewPath: integration.previewPath,
    params: paramMetadata,
  }
}

export async function serveHomePage(
  req: Request,
  integrations: RegisteredIntegration[]
): Promise<Response> {
  const template = await loadTemplate('index.html')
  // Escaping "<" keeps the JSON from closing its script element
  const calendars = JSON.stringify(integrations.map(describeCalendar)).replace(
    /</g,
    '\\u003c'
  )
  const html = template.replace('{{CALENDARS}}', () => calendars)
  return revalidated(req, html, 'text/html; charset=utf-8')
}

export async function serveServiceWorker(req: Request): Promise<Response> {
  const template = await loadTemplate('sw.js')
  const shell = JSON.stringify(['/', '/manifest.webmanifest', ...STATIC_PATHS])
  const script = template.replace("['{{SHELL}}']", () => shell)
  return revalidated(req, script, 'text/javascript; charset=utf-8')
}

export function serveManifest(
  req: Request,
  integrations: RegisteredIntegration[]
): Response {
  const icon = (name: string, size: number, purpose: string) => ({
    src: `/static/app-icons/${name}.png`,
    sizes: `${size}x${size}`,
    type: 'image/png',
    purpose,
  })
  const screenshot = (name: string, sizes: string, formFactor: string) => ({
    src: `/static/screenshots/${name}.webp`,
    sizes,
    type: 'image/webp',
    form_factor: formFactor,
    label: 'A calendar with its filters and next events',
  })
  const manifest = {
    id: '/',
    name: 'Livecal',
    short_name: 'Livecal',
    description: 'Live sport and festival calendars for your calendar app.',
    lang: 'en',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: NAVY,
    theme_color: NAVY,
    categories: ['sports', 'entertainment', 'utilities'],
    icons: [
      icon('icon-192', 192, 'any'),
      icon('icon-512', 512, 'any'),
      icon('maskable-512', 512, 'maskable'),
    ],
    screenshots: [
      screenshot('wide', '1280x800', 'wide'),
      screenshot('narrow', '780x1688', 'narrow'),
    ],
    shortcuts: integrations.map(({ id, name }) => ({ name, url: `/#${id}` })),
  }
  return revalidated(
    req,
    JSON.stringify(manifest),
    'application/manifest+json; charset=utf-8'
  )
}
