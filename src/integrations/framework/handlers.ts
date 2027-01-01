import type { IcsCalendar, IcsEvent } from 'ts-ics'
import { generateIcsCalendar } from 'ts-ics'
import {
  type CustomValidator,
  type ParamSchema,
  parseParams,
} from './params.ts'
import { createPreview } from './preview.ts'
import type { CalendarIntegration } from './types.ts'

/**
 * Validate the request's params and build the events they select.
 * Returns an error response when the params are invalid.
 */
async function loadEvents<TData, TParams>(
  req: Request,
  definition: CalendarIntegration<TData, TParams>,
  customValidator?: CustomValidator<TParams>
): Promise<{ params: TParams; data: TData; events: IcsEvent[] } | Response> {
  const rawParams = Object.fromEntries(new URL(req.url).searchParams)

  const result = parseParams<TParams>(rawParams, definition.params)
  if (!result.success) {
    return new Response(result.error, { status: 400 })
  }
  const { params } = result

  const error = customValidator?.(params)
  if (error) {
    return new Response(error, { status: 400 })
  }

  const data = await definition.fetchData(params)
  return { params, data, events: definition.toEvents(data, params) }
}

/**
 * Create the main calendar route handler for an integration.
 */
export function createCalendarHandler<TData, TParams>(
  definition: CalendarIntegration<TData, TParams>,
  customValidator?: CustomValidator<TParams>
): (req: Request) => Promise<Response> {
  return async (req: Request): Promise<Response> => {
    const loaded = await loadEvents(req, definition, customValidator)
    if (loaded instanceof Response) return loaded
    const { params, events } = loaded

    // Build calendar with metadata
    const calendarName =
      typeof definition.calendar.name === 'function'
        ? definition.calendar.name(params)
        : definition.calendar.name

    const calendar: IcsCalendar = {
      version: { value: '2.0' },
      prodId: { value: definition.calendar.prodId },
      names: [{ value: calendarName }],
      events,
    }

    // Generate ICS content
    const icsContent = generateIcsCalendar(calendar)

    // Handle content negotiation
    const contentType = req.headers.get('Content-Type')
    if (contentType?.includes('application/json')) {
      return Response.json({ cached: true, content: icsContent })
    }

    return new Response(icsContent, {
      headers: { 'Content-Type': 'text/calendar; charset=utf-8' },
    })
  }
}

/**
 * Create the preview handler: the calendar's next events as JSON for the web UI.
 */
export function createPreviewHandler<TData, TParams>(
  definition: CalendarIntegration<TData, TParams>,
  customValidator?: CustomValidator<TParams>
): (req: Request) => Promise<Response> {
  return async (req: Request): Promise<Response> => {
    const loaded = await loadEvents(req, definition, customValidator)
    if (loaded instanceof Response) return loaded
    if (definition.isComplete?.(loaded.data) === false) {
      return new Response('The source could not be loaded', { status: 502 })
    }
    return Response.json(createPreview(loaded.events, new Date()))
  }
}

/**
 * Create the options endpoint handler for dynamic select params.
 * Serves requests like /api/{id}/options?field=artists&weekend=W1
 */
export function createOptionsHandler<TData, TParams>(
  definition: CalendarIntegration<TData, TParams>
): (req: Request) => Promise<Response> {
  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url)
    const field = url.searchParams.get('field')

    if (!field) {
      return new Response('Missing required parameter: field', { status: 400 })
    }

    if (!Object.hasOwn(definition.params, field)) {
      return new Response('Unknown field', { status: 400 })
    }
    const paramDef = definition.params[field as keyof TParams]
    if (paramDef.type !== 'dynamic-select') {
      return new Response('Expected a dynamic-select field', { status: 400 })
    }

    // Only the declared dependencies are required to populate the picker.
    const schema = {} as ParamSchema<Partial<TParams>>
    for (const dep of paramDef.dependsOn ?? []) {
      schema[dep] = definition.params[dep]
    }
    const result = parseParams(Object.fromEntries(url.searchParams), schema)
    if (!result.success) return new Response(result.error, { status: 400 })

    const options = await paramDef.fetchOptions(result.params)
    return Response.json({ options })
  }
}
