# Livecal

A minimal server that converts external APIs into webcal/ICS calendar subscriptions.

## Tech Stack

- **Runtime:** [Bun](https://bun.sh/) - Fast TypeScript runtime with built-in HTTP server
- **Calendar:** [ts-ics](https://github.com/Neuvernetzung/ts-ics) - ICS/WebCal format generation
- **Testing:** [Bun test](https://bun.sh/docs/cli/test) - Built-in test runner
- **Linting/Formatting:** [Biome](https://biomejs.dev/) - Fast formatter and linter
- **Git Hooks:** [Husky](https://typicode.github.io/husky/) - Git hooks made easy

## Features

- Disk caching with configurable CRON-based refresh
- Integration-specific query parameters for customization
- Webcal subscriptions with copyable HTTP(S) calendar URLs
- Preview of the real upcoming events before you subscribe
- Installable app (PWA) that opens offline, with system, light and dark themes
- Emoji prefixes for event types
- Completed events marked with ✅

## Integrations

Each integration lives in its own folder under `src/integrations/`.

| Integration            | Endpoint                       | Documentation                                                                      |
| ---------------------- | ------------------------------ | ---------------------------------------------------------------------------------- |
| IBU Biathlon World Cup | `/api/ibu/wc.ics`              | [src/integrations/ibu/README.md](src/integrations/ibu/README.md)                   |
| Tomorrowland           | `/api/tomorrowland/lineup.ics` | [src/integrations/tomorrowland/README.md](src/integrations/tomorrowland/README.md) |
| Chess                  | `/api/chess/calendar.ics`      | [src/integrations/chess/README.md](src/integrations/chess/README.md)               |

See [Adding a New Integration](#adding-a-new-integration) for how to create new integrations.

## File Structure

```
livecal/
├── src/
│   ├── index.ts                    # Application entry point (Bun.serve)
│   │
│   ├── server/                     # Server core functionality
│   │   ├── router.ts               # Route definitions and request handling
│   │   ├── app.ts                  # Home page, manifest and service worker
│   │   ├── static.ts               # Static files and their cache headers
│   │   ├── cache.ts                # Disk caching logic
│   │   └── scheduler.ts            # CRON scheduler for cache updates
│   │
│   ├── integrations/               # All calendar integrations
│   │   ├── index.ts                # Integration registry
│   │   │
│   │   ├── framework/              # Declarative integration framework
│   │   │   ├── types.ts            # CalendarIntegration type
│   │   │   ├── params.ts           # ParamSchema types & validation
│   │   │   ├── handlers.ts         # Route handlers (calendar, preview, options)
│   │   │   ├── preview.ts          # Picks the next events for the web UI
│   │   │   ├── register.ts         # createIntegration() factory
│   │   │   └── index.ts            # Public exports
│   │   │
│   │   ├── ibu/                    # IBU Biathlon integration
│   │   │   ├── README.md           # Integration documentation
│   │   │   ├── types.ts            # API response types
│   │   │   ├── definition.ts       # Declarative integration definition
│   │   │   ├── api.ts              # External API client
│   │   │   ├── events.ts           # Transform data to ICS events
│   │   │   ├── calendar.ts         # Legacy calendar builder (for tests)
│   │   │   └── duration.ts         # Event duration estimation
│   │   │
│   │   ├── chess/                  # Chess integration (Lichess)
│   │   │   ├── README.md           # Integration documentation
│   │   │   ├── types.ts            # API response types
│   │   │   ├── definition.ts       # Declarative integration definition
│   │   │   ├── api.ts              # Rate-limited API client
│   │   │   ├── events.ts           # Filter and transform data to ICS events
│   │   │   ├── recovery.ts         # Fetch the 2026 championships once
│   │   │   ├── board-sections.ts   # Merge events split by board range
│   │   │   ├── copied-pairings.ts  # Ignore placeholder pairings
│   │   │   ├── start-times.ts      # Detect and apply late round starts
│   │   │   ├── time-control.ts     # Time control classification
│   │   │   └── federations.ts      # FIDE country codes and names
│   │   │
│   │   └── tomorrowland/           # Tomorrowland integration
│   │       ├── README.md           # Integration documentation
│   │       ├── types.ts            # API response types
│   │       ├── definition.ts       # Declarative integration definition
│   │       ├── api.ts              # External API client
│   │       ├── events.ts           # Transform data to ICS events
│   │       └── calendar.ts         # Legacy calendar builder (for tests)
│   │
│   └── static/                     # Frontend: plain ES modules, styles, icons, fonts
│
├── design/                         # Full-size icon master
│
└── tests/
    ├── app-shell.test.ts           # Home page, manifest and static file tests
    ├── cache.test.ts               # Cache request option tests
    ├── chess-calendar.test.ts      # Chess calendar output tests
    ├── chess-start-times.test.ts   # Chess late round tests
    ├── ibu-calendar.test.ts        # IBU calendar output tests
    ├── ibu-duration.test.ts        # IBU race end tests
    ├── preview.test.ts             # Event preview tests
    ├── service-worker.test.ts      # Offline behaviour tests
    ├── source-failures.test.ts     # Preview during source outages
    ├── tomorrowland-calendar.test.ts # Tomorrowland calendar output tests
    ├── tomorrowland-options.test.ts  # Tomorrowland options endpoint tests
    └── web-ui.test.ts              # Filter, schedule and picker logic tests
```

## Declarative Integration Framework

Integrations are defined declaratively - you specify **what** your integration needs, and the framework handles routing, validation, and ICS generation.

### Adding a New Integration

1. Create a new folder under `src/integrations/`:

```
src/integrations/
└── myservice/
    ├── types.ts        # API response types
    ├── definition.ts   # Declarative integration definition
    ├── api.ts          # External API client
    └── events.ts       # Transform data to ICS events
```

2. Define the integration (`definition.ts`):

```typescript
import type { IcsEvent } from 'ts-ics'
import { createIntegration } from '../framework/index.ts'
import { fetchItems } from './api.ts'
import type { MyItem, MyParams } from './types.ts'

export default createIntegration<MyItem[], MyParams>({
  // Identity
  id: 'myservice',
  name: 'My Service',
  description: 'Choose filters to customize this calendar.', // Optional help below the filters
  tagline: 'A few words about the content', // Optional, shown under the name
  color: '#8fd3b6', // Optional paper colour. Text on it is dark navy.

  // Calendar metadata
  calendar: {
    prodId: '-//Livecal//My Service//EN',
    name: 'My Service Calendar', // Can also be a function: (params) => `Calendar ${params.filter}`
  },

  // Endpoint: creates /api/myservice/calendar.ics, plus /api/myservice/preview
  endpoint: 'calendar.ics',

  // Parameter schema - defines validation, parsing, and UI metadata
  params: {
    filter: {
      type: 'text',
      label: 'Filter',
      placeholder: 'Enter filter text',
    },
    category: {
      type: 'select',
      label: 'Category',
      required: true,
      options: [
        { value: 'all', label: 'All' },
        { value: 'active', label: 'Active Only' },
      ],
    },
    showCompleted: {
      type: 'checkbox',
      label: 'Show Completed',
      default: false,
    },
  },

  // Fetch data from external API
  fetchData: async params => {
    return fetchItems(params.category, params.filter)
  },

  // Transform data to ICS events
  toEvents: (items, params) => {
    let filtered = items
    if (!params.showCompleted) {
      filtered = filtered.filter(item => !item.completed)
    }
    return filtered.map(item => ({
      uid: { value: item.id },
      stamp: { date: new Date() },
      start: { date: new Date(item.date) },
      summary: { value: item.title },
      description: { value: item.description },
    }))
  },
})
```

3. Register in `src/integrations/index.ts`:

```typescript
import myServiceIntegration from './myservice/definition.ts'

export const integrations = [
  // ... existing integrations
  myServiceIntegration,
]
```

4. Add tests for the `toEvents` function in `tests/myservice-calendar.test.ts`

### Parameter Types

| Type             | Description            | Options                                            |
| ---------------- | ---------------------- | -------------------------------------------------- |
| `text`           | Text input             | `required`, `default`, `placeholder`, `validate`   |
| `select`         | Single-select dropdown | `required`, `default`, `options`, `validate`       |
| `checkbox`       | Boolean toggle         | `default`, `legacyQuery`                           |
| `dynamic-select` | Async multi-select     | `multiple`, `dependsOn`, `fetchOptions`, `options` |

### Framework Benefits

- **No boilerplate**: Routes, validation, and ICS generation are handled automatically
- **Type-safe**: Full TypeScript support with inferred parameter types
- **Self-documenting**: Parameter schema generates UI metadata for the frontend
- **Testable**: Pure `toEvents` function makes testing straightforward

## Environment Variables

Create a `.env` file based on `.env.example`:

```env
# Server
PORT=6699
HOST=0.0.0.0

# Cache
CACHE_DIR=./cache
CACHE_CRON="0 * * * *"  # Every hour (cron format)

# Chess (optional): identifies your server to Lichess
LICHESS_USER_AGENT=ics-calendar-server
```

## Development Setup

### Prerequisites

- [Bun](https://bun.sh/) >= 1.0

### Installation

```bash
# Clone the repository
git clone <repository-url>
cd livecal

# Install dependencies
bun install

# Setup git hooks
bun run prepare

# Copy environment variables
cp .env.example .env
```

### Scripts

| Script             | Description                              |
| ------------------ | ---------------------------------------- |
| `bun run dev`      | Start development server with hot reload |
| `bun run start`    | Start production server                  |
| `bun test`         | Run tests                                |
| `bun test --watch` | Run tests in watch mode                  |
| `bun run lint`     | Run Biome linter                         |
| `bun run format`   | Format code with Biome                   |

## Testing

Tests use [Bun's test runner](https://bun.sh/docs/cli/test) and focus on verifying the final ICS calendar output for each integration.

```bash
# Run all tests
bun test

# Run tests in watch mode
bun test --watch

# Run specific test file
bun test tests/ibu-calendar.test.ts
```

Test files are named `{integration}-calendar.test.ts` and test the `buildCalendar()` function output.

## Docker

Build and run a local image with the port published only on the host.

```bash
docker build -t livecal .
docker run -p 127.0.0.1:6699:6699 livecal
```

The [Dockerfile](Dockerfile) installs production dependencies and runs as
`bun`. The [Compose configuration](docker-compose.yml) uses the published
image and mounts the named cache volume at `/app/cache`. Before upgrading an
existing volume, back it up and ensure the container's `bun` user can write
the directory and its contents, including `chess.sqlite`. Keep this directory
dedicated to Livecal. Scheduled cleanup removes JSON files.

### Cloudflare Tunnel

- If `cloudflared` runs on the Docker host, point it at
  `http://127.0.0.1:6699`. Compose defaults to this loopback binding.
- If it runs in another container, put the two services on a shared private
  Docker network, remove the port publication and use `http://livecal:6699`
  with the default internal port.
- For a connector on a different machine, set `BIND_ADDRESS` in the Compose
  environment to the host's private address and restrict access to the
  connector in the firewall. Keep the origin port closed to the Internet.

After redeploying, verify the public home page and an existing subscription
through the tunnel. Publishing an image does not update running containers.
