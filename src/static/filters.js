/** Filter values: text and select are strings, checkboxes are booleans and
 * multi-selects are lists of { value, label }. */

function defaultValue(param) {
  switch (param.type) {
    case 'checkbox':
      return param.defaultValue === true
    case 'multi-select-dynamic':
      return []
    case 'select':
      return param.defaultValue ?? param.options?.[0]?.value ?? ''
    default:
      return param.defaultValue ?? ''
  }
}

function isItem(param, item) {
  if (typeof item?.value !== 'string' || typeof item.label !== 'string') {
    return false
  }
  return param.options?.some(option => option.value === item.value) ?? true
}

function isValid(param, value) {
  switch (param.type) {
    case 'checkbox':
      return typeof value === 'boolean'
    case 'multi-select-dynamic':
      return Array.isArray(value) && value.every(item => isItem(param, item))
    case 'select':
      return param.options.some(option => option.value === value)
    default:
      return typeof value === 'string'
  }
}

/** Start from saved values, ignoring any that no longer fit the calendar. */
export function restoreFilters(params, saved) {
  return Object.fromEntries(
    params.map(param => {
      const value = saved?.[param.name]
      return [param.name, isValid(param, value) ? value : defaultValue(param)]
    })
  )
}

/** Leaves out values that match the server's own defaults. */
export function buildQuery(params, filters) {
  const query = new URLSearchParams()
  for (const param of params) {
    const value = filters[param.name]
    if (param.type === 'checkbox') {
      if (value !== (param.defaultValue === true)) {
        query.set(param.name, String(value))
      }
    } else if (param.type === 'multi-select-dynamic') {
      if (value.length > 0) {
        query.set(param.name, value.map(item => item.value).join(','))
      }
    } else if (value) {
      query.set(param.name, value)
    }
  }
  const text = query.toString()
  return text ? `?${text}` : ''
}

/** Selections made for one weekend, for example, may not exist in the next. */
export function clearDependents(params, filters, changedName) {
  const cleared = { ...filters }
  for (const param of params) {
    if (param.dependsOn === changedName) cleared[param.name] = []
  }
  return cleared
}

export function toggleItem(items, option) {
  return items.some(item => item.value === option.value)
    ? items.filter(item => item.value !== option.value)
    : [...items, { value: option.value, label: option.label }]
}
