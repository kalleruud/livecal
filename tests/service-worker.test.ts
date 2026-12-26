import { beforeEach, describe, expect, test } from 'bun:test'

const ORIGIN = 'https://livecal.example'
const source = (await Bun.file('src/static/sw.js').text()).replace(
  "['{{SHELL}}']",
  JSON.stringify(['/', '/static/app.js'])
)

type Network = (path: string) => Response | Promise<Response>

function reply(type: string, body = '', init: ResponseInit = {}): Response {
  return new Response(body, { ...init, headers: { 'Content-Type': type } })
}
const json = (body: string) => reply('application/json', body)
const html = (body: string) => reply('text/html', body)
const script = (body: string) => reply('text/javascript', body)

/** The parts of the Cache API that the worker uses */
class FakeCache {
  entries = new Map<string, Response>()
  private key(request: Request | string) {
    return new URL(typeof request === 'string' ? request : request.url, ORIGIN)
      .href
  }
  async put(request: Request | string, response: Response) {
    this.entries.delete(this.key(request))
    this.entries.set(this.key(request), response)
  }
  async match(request: Request | string) {
    return this.entries.get(this.key(request))?.clone()
  }
  async keys() {
    return [...this.entries.keys()].map(url => new Request(url))
  }
  async delete(request: Request) {
    return this.entries.delete(request.url)
  }
}

let network: Network
let request: (path: string) => Promise<Response | undefined>
let run: (type: 'install' | 'activate') => Promise<unknown>
let isStorageBlocked: boolean
let shell: FakeCache

beforeEach(() => {
  const listeners: Record<string, (event: unknown) => void> = {}
  shell = new FakeCache()
  isStorageBlocked = false
  const caches = new Map([['livecal-shell', shell]])
  const worker = {
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    location: { origin: ORIGIN },
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      listeners[type] = listener
    },
  }
  const cacheStorage = {
    open: async (name: string) => {
      if (isStorageBlocked) throw new Error('Storage is blocked')
      if (!caches.has(name)) caches.set(name, new FakeCache())
      return caches.get(name)
    },
  }
  const fetcher = async (req: Request) => network(req.url.slice(ORIGIN.length))
  class WorkerRequest extends Request {
    constructor(path: string) {
      super(ORIGIN + path)
    }
  }
  new Function('self', 'caches', 'fetch', 'Request', source)(
    worker,
    cacheStorage,
    fetcher,
    WorkerRequest
  )

  run = async type => {
    let work: Promise<unknown> | undefined
    listeners[type]?.({ waitUntil: (w: Promise<unknown>) => (work = w) })
    await work
  }

  request = async path => {
    let answer: Promise<Response> | undefined
    const pending: Promise<unknown>[] = []
    listeners.fetch?.({
      request: new Request(ORIGIN + path),
      respondWith: (response: Promise<Response>) => (answer = response),
      waitUntil: (work: Promise<unknown>) => pending.push(work),
    })
    const response = await answer
    await Promise.all(pending)
    return response
  }
})

const offline: Network = () => {
  throw new TypeError('Failed to fetch')
}

describe('service worker', () => {
  test('answers from the network while it works', async () => {
    network = () => json('old')
    await request('/api/ibu/preview')
    network = () => json('new')
    const response = await request('/api/ibu/preview')

    expect(await response?.text()).toBe('new')
    expect(response?.headers.has('X-Saved-At')).toBe(false)
  })

  test('answers offline with the saved preview for the same filters', async () => {
    network = json
    await request('/api/ibu/preview?gender=M')
    await request('/api/ibu/preview?gender=W')
    network = offline
    const response = await request('/api/ibu/preview?gender=M')

    expect(await response?.text()).toBe('/api/ibu/preview?gender=M')
    const savedAt = Date.parse(response?.headers.get('X-Saved-At') ?? '')
    expect(Date.now() - savedAt).toBeLessThan(5000)
  })

  test('uses a saved preview when the server fails', async () => {
    network = () => json('saved')
    await request('/api/chess/preview')
    network = () => new Response('Bad gateway', { status: 502 })

    expect(await (await request('/api/chess/preview'))?.text()).toBe('saved')
  })

  test('passes on the explanation of invalid filters', async () => {
    network = () => json('saved')
    await request('/api/ibu/preview')
    network = () => new Response('Turn on races', { status: 400 })

    expect((await request('/api/ibu/preview'))?.status).toBe(400)
  })

  test('reports an error when nothing is saved', async () => {
    network = offline

    expect((await request('/api/ibu/preview'))?.type).toBe('error')
  })

  test('opens the app offline, whatever the query', async () => {
    network = () => html('app')
    await request('/')
    network = offline

    expect(await (await request('/?source=pwa'))?.text()).toBe('app')
  })

  test('never answers for calendar subscriptions', async () => {
    network = () => new Response('ics')

    expect(await request('/api/ibu/wc.ics')).toBeUndefined()
    expect(await request('/health')).toBeUndefined()
  })

  test('keeps a limited number of saved answers', async () => {
    network = json
    for (let i = 0; i < 65; i++) await request(`/api/ibu/preview?season=${i}`)
    network = offline

    expect((await request('/api/ibu/preview?season=4'))?.type).toBe('error')
    expect((await request('/api/ibu/preview?season=5'))?.ok).toBe(true)
  })
  test('keeps the saved copy when something else answers', async () => {
    network = path => (path === '/' ? html('app') : json('saved'))
    await request('/')
    await request('/api/ibu/preview')
    network = path => (path === '/' ? json('{}') : html('Sign in'))
    await request('/')
    await request('/api/ibu/preview')
    network = offline

    expect(await (await request('/'))?.text()).toBe('app')
    expect(await (await request('/api/ibu/preview'))?.text()).toBe('saved')
  })

  test('works online when storage is blocked', async () => {
    isStorageBlocked = true
    network = () => json('new')

    expect(await (await request('/api/ibu/preview'))?.text()).toBe('new')
  })
})

describe('service worker updates', () => {
  const release =
    (version: string): Network =>
    path =>
      path === '/' ? html(version) : script(version)

  test('saves the whole app when it installs', async () => {
    network = release('v1')
    await run('install')
    network = offline

    expect(await (await request('/'))?.text()).toBe('v1')
    expect(await (await request('/static/app.js'))?.text()).toBe('v1')
  })

  test('keeps the previous version when a file is missing or wrong', async () => {
    network = release('v1')
    await run('install')

    for (const wrong of [
      reply('text/javascript', '', { status: 404 }),
      html('Sign in'),
    ]) {
      network = path => (path === '/' ? html('v2') : wrong)
      await expect(run('install')).rejects.toThrow('Cannot save /static/app.js')
    }
    network = offline

    expect(await (await request('/'))?.text()).toBe('v1')
    expect(await (await request('/static/app.js'))?.text()).toBe('v1')
  })

  test('removes files that the new version no longer has', async () => {
    await shell.put('/static/old.js', script('old'))
    network = release('v2')
    await run('install')
    await run('activate')

    expect([...shell.entries.keys()].sort()).toEqual([
      `${ORIGIN}/`,
      `${ORIGIN}/static/app.js`,
    ])
  })
})
