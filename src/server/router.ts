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

export async function handleRequest(req: Request): Promise<Response> {
  const { pathname } = new URL(req.url)
  const route = routes.find(r => r.path === pathname)
  if (route) return route.handler(req)

  return (await serveStatic(req)) ?? new Response('Not Found', { status: 404 })
}
