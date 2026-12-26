import { Glob } from 'bun'

const STATIC_DIR = new URL('../static/', import.meta.url).pathname

/** Rendered by the router or served from the root, never as plain files */
const TEMPLATES = ['index.html', 'sw.js']

/**
 * Cloudflare and browsers cache static files by extension unless told not to.
 * Unversioned code must be revalidated, or a deploy leaves stale scripts behind.
 */
const REVALIDATE = 'no-cache'
const ONE_WEEK = 'public, max-age=604800'

const files = new Set(
  [...new Glob('**/*').scanSync(STATIC_DIR)].filter(
    name => !TEMPLATES.includes(name)
  )
)

/** Public paths of every static file, for offline precaching */
export const STATIC_PATHS = [...files]
  .filter(name => !/^screenshots\/|\.txt$/.test(name))
  .map(name => `/static/${name}`)
  .sort()

export async function loadTemplate(name: string): Promise<string> {
  return Bun.file(STATIC_DIR + name).text()
}

/** Respond with a body the client revalidates, or 304 when it is unchanged. */
export function revalidated(
  req: Request,
  body: string | ArrayBuffer,
  contentType: string
): Response {
  const etag = `"${Bun.hash(body).toString(36)}"`
  const headers = {
    'Content-Type': contentType,
    'Cache-Control': REVALIDATE,
    ETag: etag,
  }
  // Proxies weaken the tag when they compress the body
  const known = req.headers.get('If-None-Match')?.replace(/^W\//, '')
  if (known === etag) return new Response(null, { status: 304, headers })
  return new Response(body, { headers })
}

export async function serveStatic(req: Request): Promise<Response | null> {
  const name = new URL(req.url).pathname.match(/^\/static\/(.+)$/)?.[1]
  if (!name || !files.has(name)) return null

  const file = Bun.file(STATIC_DIR + name)
  if (/\.(png|webp|woff2)$/.test(name)) {
    return new Response(file, { headers: { 'Cache-Control': ONE_WEEK } })
  }
  return revalidated(req, await file.arrayBuffer(), file.type)
}
