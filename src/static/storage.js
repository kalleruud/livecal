/** localStorage throws when blocked or full. Remembering is optional. */
export function load(key) {
  try {
    return JSON.parse(localStorage.getItem(`livecal:${key}`))
  } catch {
    return null
  }
}

export function save(key, value) {
  try {
    localStorage.setItem(`livecal:${key}`, JSON.stringify(value))
  } catch {
    // The choice still applies until the page closes
  }
}
