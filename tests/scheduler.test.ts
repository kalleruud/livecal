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
