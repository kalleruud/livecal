# Caching

The cache stores generated calendars on disk to reduce external API calls.

## Configuration

- `CACHE_DIR` - Directory for cached files (default: `./cache`)

## How It Works

1. When a calendar is requested, check if a cached version exists
2. If cached, return the cached content
3. If not cached, fetch from external API, store result, and return

## Cache Keys

Each integration generates cache keys via `getCacheKey(params)`. Keys are based on:

- Integration ID
- Query parameters

## File Structure

```
cache/
├── ibu-wc.ics
└── {integration}-{params}.ics
```

## Cache Invalidation

Caches are refreshed by the scheduler on a CRON schedule. Manual invalidation can be done by deleting files from the cache directory.

## Request Options

`request(url, integrationId, options)` accepts these optional settings:

- `fetcher` - Replaces the global `fetch`, for example to add headers or rate limiting. It runs only on a cache miss.
- `maxAge` - Refetches after this many milliseconds, without waiting for the scheduled refresh.
- `parse` - Converts the response text to data. Defaults to `JSON.parse`. A response that fails to parse is not cached.

If a refetch fails with a network error or an error status, the previous content is used when it is still available.
