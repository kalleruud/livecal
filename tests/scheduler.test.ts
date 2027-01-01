import { expect, test } from 'bun:test'
import { isRunning, start, stop } from '../src/server/scheduler.ts'

test('starts and stops the configured cache refresh job', () => {
  expect(isRunning()).toBe(false)
  try {
    start(() => {})
    expect(isRunning()).toBe(true)
  } finally {
    stop()
  }
  expect(isRunning()).toBe(false)
})

test('accepts numeric steps in existing cache schedules', () => {
  const previous = process.env.CACHE_CRON
  try {
    process.env.CACHE_CRON = '0/5 * * * *'
    start(() => {})
    expect(isRunning()).toBe(true)
  } finally {
    stop()
    if (previous === undefined) delete process.env.CACHE_CRON
    else process.env.CACHE_CRON = previous
  }
})
