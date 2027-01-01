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
    fetcher = fetch,
    parse = JSON.parse,
    maxAge = Infinity,
  }: RequestOptions<T> = {}
): Promise<T> {
  const key: CacheKey = `${integrationId}-${url.toString()}`

  const cachedContent = await get(key)
  if (cachedContent && hasValidCache(key, maxAge)) {
    console.log(`Cache hit for ${url}`)
    return parse(cachedContent)
  }

  console.log(`Cache miss for ${url}, fetching...`)
  let response: Response
  try {
    response = await fetcher(url)
  } catch (error) {
    if (!cachedContent) throw error
    console.warn(`Using stale cache for ${url} due to fetch error: ${error}`)
    return parse(cachedContent)
  }
  if (response.ok) {
    const text = await response.text()
    const data = parse(text)
    await set(key, text)
    console.log(`Fetched and cached ${url}`)
    return data
  }

  if (cachedContent) {
    console.warn(
      `Using stale cache for ${url} due to fetch error: ${response.status} - ${response.statusText}`
    )
    return parse(cachedContent)
  }
  throw new Error(
    `Failed to fetch ${url} (${response.status}): ${response.statusText} ${await response.text()}`,
    { cause: response.status }
  )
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
  const invalidPathCaracters = /[<>:"/\\|?*]/g
  await ensureCacheDir()
  const path = join(
    cacheDir,
    `${key.replaceAll(invalidPathCaracters, '_')}.json`
  )
  cache.set(key, { isValid: true, storedAt: Date.now(), path })
  await Bun.write(path, content)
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
