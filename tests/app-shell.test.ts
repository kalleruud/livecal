import { describe, expect, test } from 'bun:test'
import { getAllRoutes, integrations } from '../src/integrations/index.ts'
import { addRoute, handleRequest } from '../src/server/router.ts'
import { STATIC_PATHS } from '../src/server/static.ts'

for (const { route, integration } of getAllRoutes()) {
  addRoute(route, integration)
}

function get(path: string, headers = {}): Promise<Response> {
  return handleRequest(new Request(`http://localhost${path}`, { headers }))
}

interface Manifest {
  start_url: string
  icons: Array<{ src: string; sizes: string; purpose: string }>
  screenshots: Array<{ src: string }>
  shortcuts: Array<{ name: string; url: string }>
}

/** Reads the real dimensions from a PNG header */
async function pngSize(response: Response): Promise<string> {
  const view = new DataView(await response.arrayBuffer())
  expect(view.getUint32(0)).toBe(0x89504e47)
  return `${view.getUint32(16)}x${view.getUint32(20)}`
}

describe('home page', () => {
  test('describes every calendar once', async () => {
    const html = await (await get('/')).text()
    const json = html.match(
      /<script id="calendars"[^>]*>([^<]*)<\/script>/
    )?.[1]
    const calendars = JSON.parse(json ?? '')

    expect(calendars.map((c: { id: string }) => c.id)).toEqual(
      integrations.map(integration => integration.id)
    )
    expect(calendars[0]).toMatchObject({
      name: 'IBU Biathlon World Cup',
      path: '/api/ibu/wc.ics',
      previewPath: '/api/ibu/preview',
      color: '#7cc4f5',
    })
  })

  test('only refers to files that exist', async () => {
    const html = await (await get('/')).text()
    const paths = [...html.matchAll(/(?:href|src)="(\/[^"]+)"/g)].map(m => m[1])

    expect(paths.length).toBeGreaterThan(5)
    for (const path of paths) {
      expect([path, (await get(path ?? '')).status]).toEqual([path, 200])
    }
  })

  test('uses no SVG for the favicon or app icon', async () => {
    const html = await (await get('/')).text()

    expect(html).not.toMatch(/rel="[^"]*icon"[^>]*svg/)
  })
})

describe('manifest', () => {
  test('is installable and its images have the stated sizes', async () => {
    const response = await get('/manifest.webmanifest')
    const manifest = (await response.json()) as Manifest

    expect(response.headers.get('Content-Type')).toContain(
      'application/manifest+json'
    )
    expect(manifest).toMatchObject({ start_url: '/', display: 'standalone' })
    expect(manifest.icons.map(i => i.purpose)).toEqual([
      'any',
      'any',
      'maskable',
    ])
    for (const { src, sizes } of manifest.icons) {
      expect(await pngSize(await get(src))).toBe(sizes)
    }
    for (const { src } of manifest.screenshots) {
      expect((await get(src)).status).toBe(200)
    }
  })

  test('offers a shortcut to every calendar', async () => {
    const response = await get('/manifest.webmanifest')
    const manifest = (await response.json()) as Manifest

    expect(manifest.shortcuts).toContainEqual({
      name: 'Chess',
      url: '/#chess',
    })
    expect(manifest.shortcuts).toHaveLength(integrations.length)
  })
})

describe('static files', () => {
  test('the service worker saves the whole app', async () => {
    const script = await (await get('/sw.js')).text()

    expect(script).not.toContain('{{SHELL}}')
    for (const path of ['/', '/manifest.webmanifest', ...STATIC_PATHS]) {
      expect(script).toContain(`"${path}"`)
      expect((await get(path)).status).toBe(200)
    }
  })

  test('code is revalidated, so a proxy cannot keep an old version', async () => {
    for (const path of ['/', '/sw.js', '/static/app.js', '/static/app.css']) {
      const response = await get(path)
      const etag = response.headers.get('ETag') ?? ''

      expect(response.headers.get('Cache-Control')).toBe('no-cache')
      expect((await get(path, { 'If-None-Match': etag })).status).toBe(304)
      // Cloudflare weakens the tag when it compresses
      const weak = await get(path, { 'If-None-Match': `W/${etag}` })
      expect(weak.status).toBe(304)
      const changed = await get(path, { 'If-None-Match': '"old"' })
      expect(changed.status).toBe(200)
    }
  })

  test('scripts have a type that browsers accept for modules', async () => {
    const response = await get('/static/app.js')

    expect(response.headers.get('Content-Type')).toContain('text/javascript')
  })

  test('serves nothing outside the static folder', async () => {
    for (const path of [
      '/app.js',
      '/static/index.html',
      '/static/../server/router.ts',
      '/static/%2e%2e/server/router.ts',
      '/static/..%2fserver/router.ts',
    ]) {
      expect([path, (await get(path)).status]).toEqual([path, 404])
    }
  })
})

describe('HTTP response policy', () => {
  test('only loads code from the app and disallows framing', async () => {
    const response = await get('/')
    const policy = response.headers.get('Content-Security-Policy')
    expect(policy).toContain("default-src 'self'")
    expect(policy).toContain("frame-ancestors 'none'")
    expect(policy).not.toContain('unsafe-inline')
    const html = await response.text()
    expect(html).not.toMatch(/<script>|\son\w+=|\sstyle=/i)
    expect(html).toContain('src="/static/theme-init.js"')
    expect(STATIC_PATHS).toContain('/static/theme-init.js')
    for (const path of ['/static/app.js', '/health', '/missing']) {
      const { headers } = await get(path)
      expect(headers.get('X-Content-Type-Options')).toBe('nosniff')
      expect(headers.get('Referrer-Policy')).toBe('no-referrer')
    }
  })

  test('rejects unsupported methods before calling a handler', async () => {
    const url = 'http://localhost/health'
    const post = await handleRequest(new Request(url, { method: 'POST' }))
    expect(post.status).toBe(405)
    expect(post.headers.get('Allow')).toBe('GET, HEAD')
    expect((await handleRequest(new Request(url, { method: 'HEAD' }))).ok).toBe(
      true
    )
  })

  test('keeps internal error details out of responses', async () => {
    addRoute({
      path: '/test-error',
      handler: async () => {
        throw new Error('private upstream details')
      },
    })
    const response = await get('/test-error')
    expect(response.status).toBe(500)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.text()).toBe('Internal Server Error')
  })
})
