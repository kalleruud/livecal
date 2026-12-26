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
