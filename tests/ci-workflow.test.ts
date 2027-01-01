import { describe, expect, test } from 'bun:test'

describe('CI workflow', () => {
  test('defines a build script for CI and Docker builds', async () => {
    const packageJson = await Bun.file('package.json').json()

    expect(packageJson.scripts.build).toBe(
      'bun build src/index.ts --target bun --outfile dist/index.js'
    )
  })

  test('runs checks, lint, tests, and build before merging to main', async () => {
    const workflow = await Bun.file('.github/workflows/ci.yml').text()

    expect(workflow).toContain('name: CI')
    expect(workflow).toContain('pull_request:')
    expect(workflow).toContain('- main')
    expect(workflow).toContain('push:')
    expect(workflow).toContain('uses: actions/checkout@')
    expect(workflow).toContain('uses: oven-sh/setup-bun@')
    expect(workflow).toContain('run: bun install --frozen-lockfile')
    expect(workflow).toContain('run: bun run check')
    expect(workflow).toContain('run: bun run lint')
    expect(workflow).toContain('run: bun test')
    expect(workflow).toContain('run: bun run build')
  })

  test('pins CI and publishing actions to full commit IDs', async () => {
    for (const file of ['ci.yml', 'build-docker.yml']) {
      const workflow = await Bun.file(`.github/workflows/${file}`).text()
      const actions = [...workflow.matchAll(/uses: (\S+)/g)]
      expect(actions.length).toBeGreaterThan(0)
      for (const [, action] of actions) expect(action).toMatch(/@[a-f0-9]{40}$/)
    }
  })

  test('defaults to a local port and a non-root production image', async () => {
    const compose = await Bun.file('docker-compose.yml').text()
    expect(compose).toContain('${BIND_ADDRESS:-127.0.0.1}:6699:')
    expect(compose).toContain('livecal-cache:/app/cache')
    const dockerfile = await Bun.file('Dockerfile').text()
    expect(dockerfile).toContain('bun install --frozen-lockfile --production')
    expect(dockerfile).toContain('chown bun:bun /app/cache')
    expect(dockerfile).toContain('USER bun')
  })
})
