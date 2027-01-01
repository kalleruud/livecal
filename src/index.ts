import { getAllRoutes } from './integrations/index.ts'
import * as cache from './server/cache.ts'
import { addRoute, handleRequest } from './server/router.ts'
import * as scheduler from './server/scheduler.ts'

for (const { route, integration } of getAllRoutes()) {
  addRoute(route, integration)
}

scheduler.start(async () => {
  console.log('Scheduled cache invalidation triggered')
  await cache.clear()
})

const port = Number(process.env.PORT) || 6699
const hostname = process.env.HOST || '0.0.0.0'

const server = Bun.serve({
  port,
  hostname,
  // Cold calendars queue many upstream requests; Bun's default is 10 seconds
  idleTimeout: 120,
  fetch: handleRequest,
})

console.log(`Server running at http://${server.hostname}:${server.port}`)
