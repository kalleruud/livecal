// Always prefers the network, so online visitors never see an outdated app or
// calendar. Saved copies only answer when the server cannot be reached or fails.

const SHELL_CACHE = 'livecal-shell'
const DATA_CACHE = 'livecal-data'
const DATA_LIMIT = 60
const SHELL = ['{{SHELL}}']

self.addEventListener('install', event => {
  event.waitUntil(saveShell())
})

self.addEventListener('activate', event => {
  event.waitUntil(removeOldShell().then(() => self.clients.claim()))
})

self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return

  if (/^\/api\/[^/]+\/(preview|options)$/.test(url.pathname)) {
    const isUsable = response => hasType(response, 'json')
    event.respondWith(
      answer(event, {
        cacheName: DATA_CACHE,
        key: request,
        isUsable,
        save: saveData,
      })
    )
  } else if (SHELL.includes(url.pathname)) {
    const isUsable = response => isShellFile(url.pathname, response)
    event.respondWith(
      answer(event, {
        cacheName: SHELL_CACHE,
        key: url.pathname,
        isUsable,
        save,
      })
    )
  }
})

async function answer(event, { cacheName, key, isUsable, save }) {
  // Storage can be blocked or full. Online use must work without it.
  const cache = await caches.open(cacheName).catch(() => null)
  const response = await fetch(event.request).catch(() => null)
  if (response && response.status < 500) {
    if (cache && isUsable(response)) {
      event.waitUntil(save(cache, key, response.clone()).catch(() => {}))
    }
    return response
  }
  const saved = await cache?.match(key, { ignoreVary: true })
  return saved ?? response ?? Response.error()
}

function hasType(response, type) {
  const actual = response.headers.get('Content-Type') ?? ''
  return response.ok && !response.redirected && actual.includes(type)
}

/** A gateway or sign-in page can answer any request with its own HTML. */
function isShellFile(path, response) {
  if (path === '/') return hasType(response, 'text/html')
  return hasType(response, '') && !hasType(response, 'text/html')
}

function save(cache, key, response) {
  return cache.put(key, response)
}

async function saveShell() {
  const cache = await caches.open(SHELL_CACHE)
  const files = await Promise.all(
    SHELL.map(async path => {
      const response = await fetch(new Request(path, { cache: 'reload' }))
      if (!isShellFile(path, response)) throw new Error(`Cannot save ${path}`)
      return { path, response }
    })
  )
  await Promise.all(
    files.map(({ path, response }) => cache.put(path, response))
  )
  await self.skipWaiting()
}

async function removeOldShell() {
  const cache = await caches.open(SHELL_CACHE)
  for (const request of await cache.keys()) {
    if (!SHELL.includes(new URL(request.url).pathname)) {
      await cache.delete(request)
    }
  }
}

async function saveData(cache, request, response) {
  const headers = new Headers(response.headers)
  headers.set('X-Saved-At', new Date().toISOString())
  const body = await response.arrayBuffer()
  await cache.put(request, new Response(body, { headers }))

  const saved = await cache.keys()
  const excess = saved.slice(0, Math.max(0, saved.length - DATA_LIMIT))
  await Promise.all(excess.map(old => cache.delete(old)))
}
