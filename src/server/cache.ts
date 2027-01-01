import { mkdir, readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'

const cacheDir = process.env.CACHE_DIR || './cache'

/*
 * CacheKey format: `${integrationId}-${endpointId}`
 */
type CacheKey = `${string}-${string}`
type CacheValue = {
  isValid: boolean
  storedAt: number
  path: string
}

const cache = new Map<CacheKey, CacheValue>()
const pending = new Map<CacheKey, Promise<{ text: string }>>()

function fetchWithTimeout(url: string): Promise<Response> {
  return fetch(url, { signal: AbortSignal.timeout(15_000) })
}

async function ensureCacheDir(): Promise<void> {
  await mkdir(cacheDir, { recursive: true })
}

export interface RequestOptions<T> {
  /** Replaces the global fetch, e.g. to add headers or rate limiting */
  fetcher?: (url: string) => Promise<Response>
  /** Parses the response text. Defaults to JSON.parse. */
  parse?: (text: string) => T
  /** Refetch after this many milliseconds, even before the scheduled refresh */
  maxAge?: number
}

/*
 * Main request function with caching
 */
export default async function request<T extends object>(
  url: string,
  integrationId: string,
  {
    fetcher = fetchWithTimeout,
    parse = JSON.parse,
    maxAge = Infinity,
  }: RequestOptions<T> = {}
): Promise<T> {
  const key: CacheKey = `${integrationId}-${url}`
  const cachedContent = await get(key)
  if (cachedContent !== null && hasValidCache(key, maxAge)) {
    return parse(cachedContent)
  }

  // Share the network request, but give each consumer its own parsed data.
  const existing = pending.get(key)
  if (existing) return parse((await existing).text)

  async function refresh() {
    let text: string
    try {
      const response = await fetcher(url)
      if (!response.ok) {
        await response.body?.cancel()
        throw new Error(
          `Failed to fetch ${integrationId} (${response.status})`,
          {
            cause: response.status,
          }
        )
      }
      text = await response.text()
    } catch (error) {
      if (cachedContent === null) throw error
      console.warn(`Using stale cache for ${integrationId}`)
      return { text: cachedContent, data: parse(cachedContent) }
    }
    const data = parse(text)
    await set(key, text)
    return { text, data }
  }

  const result = refresh()
  pending.set(key, result)
  try {
    return (await result).data
  } finally {
    pending.delete(key)
  }
}

/*
 * Retrieve content from cache
 */
async function get(key: CacheKey): Promise<string | null> {
  const cached = cache.get(key)
  if (!cached) return null

  const file = Bun.file(cached.path)
  if (!(await file.exists())) return null

  return file.text()
}

/*
 * Retrieve content from cache
 */
function hasValidCache(key: CacheKey, maxAge: number): boolean {
  const cached = cache.get(key)
  if (!cached?.isValid) return false
  return Date.now() - cached.storedAt < maxAge
}

/*
 * Store content in cache
 */
async function set(key: CacheKey, content: string): Promise<void> {
  await ensureCacheDir()
  const filename = new Bun.CryptoHasher('sha256').update(key).digest('hex')
  const path = join(cacheDir, `${filename}.json`)
  await Bun.write(path, content)
  cache.set(key, { isValid: true, storedAt: Date.now(), path })
}

/*
 * Invalidate a specific cache entry
 */
export async function invalidate(key: CacheKey): Promise<void> {
  const cached = cache.get(key)
  if (!cached) return
  cache.set(key, { ...cached, isValid: false })
}

/*
 * Hard clear the entire cache, including files on disk
 */
export async function clear(): Promise<void> {
  await ensureCacheDir()
  const files = (await readdir(cacheDir)).filter(file => file.endsWith('.json'))
  await Promise.all(files.map(file => unlink(join(cacheDir, file))))
  cache.clear()
  console.log(`Cache cleared: ${files.length} files removed`)
}
