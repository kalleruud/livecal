import { describe, expect, test } from 'bun:test'
import request from '../src/server/cache.ts'

const uniqueUrl = () => `https://cache.test/${crypto.randomUUID()}`

describe('cache request options', () => {
  test('uses the custom fetcher and parser, then serves from cache', async () => {
    const url = uniqueUrl()
    const requested: string[] = []
    const options = {
      fetcher: async (target: string) => {
        requested.push(target)
        return new Response('a\nb')
      },
      parse: (text: string) => text.split('\n'),
    }

    expect(await request(url, 'test', options)).toEqual(['a', 'b'])
    expect(await request(url, 'test', options)).toEqual(['a', 'b'])
    expect(requested).toEqual([url])
  })

  test('refetches after maxAge and falls back to stale content', async () => {
    const url = uniqueUrl()
    const get = (version: number, maxAge?: number) =>
      request<{ version: number }>(url, 'test', {
        fetcher: async () => Response.json({ version }),
        maxAge,
      })

    expect(await get(1)).toEqual({ version: 1 })
    expect(await get(2, 60_000)).toEqual({ version: 1 })
    expect(await get(3, 0)).toEqual({ version: 3 })

    const offline = request<{ version: number }>(url, 'test', {
      fetcher: () => Promise.reject(new Error('offline')),
      maxAge: 0,
    })
    expect(await offline).toEqual({ version: 3 })
  })

  test('parses JSON by default', async () => {
    const fetcher = async () => Response.json({ ok: true })

    expect(
      await request<{ ok: boolean }>(uniqueUrl(), 'test', { fetcher })
    ).toEqual({ ok: true })
  })

  test('does not cache a response that fails to parse', async () => {
    const url = uniqueUrl()

    await expect(
      request(url, 'test', { fetcher: async () => new Response('<html>') })
    ).rejects.toThrow()
    expect(
      await request<{ ok: boolean }>(url, 'test', {
        fetcher: async () => Response.json({ ok: true }),
      })
    ).toEqual({ ok: true })
  })
})

test('concurrent cache misses share a fetch and return independent objects', async () => {
  const url = uniqueUrl()
  let count = 0
  const fetcher = async () => Response.json({ count: ++count })
  const read = () => request(url, 'test', { fetcher })
  const [first, second] = await Promise.all([read(), read()])
  expect(count).toBe(1)
  expect(first).toEqual(second)
  expect(first).not.toBe(second)
})

test('failed refreshes omit URLs and response bodies and allow retry', async () => {
  const url = uniqueUrl()
  const fetcher = async () =>
    new Response('private upstream details', { status: 404 })
  await expect(request(url, 'test', { fetcher })).rejects.toMatchObject({
    message: 'Failed to fetch test (404)',
    cause: 404,
  })
  expect(
    await request(url, 'test', {
      fetcher: async () => Response.json({ ok: true }),
    })
  ).toEqual({ ok: true })
})
