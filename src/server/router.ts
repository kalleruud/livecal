import type {
  RegisteredIntegration,
  Route,
} from '../integrations/framework/index.ts'
import { serveHomePage, serveManifest, serveServiceWorker } from './app.ts'
import { serveStatic } from './static.ts'

const routes: Route[] = [
  {
    path: '/health',
    handler: () => new Response('ok'),
  },
  {
    path: '/',
    handler: req => serveHomePage(req, [...integrations]),
  },
  {
    path: '/manifest.webmanifest',
    handler: req => serveManifest(req, [...integrations]),
  },
  {
    // Served from the root so that it controls the whole site
    path: '/sw.js',
    handler: serveServiceWorker,
  },
]

const integrations = new Set<RegisteredIntegration>()

export function addRoute(
  route: Route,
  integration?: RegisteredIntegration
): void {
  routes.push(route)
  if (integration) integrations.add(integration)
}

async function dispatch(req: Request): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'GET, HEAD' },
    })
  }

  const { pathname } = new URL(req.url)
  const route = routes.find(r => r.path === pathname)
  if (route) return route.handler(req)

  return (await serveStatic(req)) ?? new Response('Not Found', { status: 404 })
}

export async function handleRequest(req: Request): Promise<Response> {
  let response: Response
  try {
    response = await dispatch(req)
  } catch (error) {
    console.error('Error handling request:', error)
    response = new Response('Internal Server Error', {
      status: 500,
      headers: { 'Cache-Control': 'no-store' },
    })
  }

  response.headers.set('X-Content-Type-Options', 'nosniff')
  response.headers.set('Referrer-Policy', 'no-referrer')
  response.headers.set('X-Frame-Options', 'DENY')
  response.headers.set(
    'Content-Security-Policy',
    "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'none'"
  )
  return response
}
