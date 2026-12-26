function copyWithTextarea(text) {
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  document.body.append(textarea)
  textarea.focus()
  textarea.setSelectionRange(0, text.length)
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    textarea.remove()
  }
}

/** The clipboard API needs HTTPS and can hang on a permission prompt. */
export async function copyText(text) {
  const focused = document.activeElement
  const copied = copyWithTextarea(text)
  focused?.focus()
  if (copied) return true

  try {
    await Promise.race([
      navigator.clipboard.writeText(text),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Clipboard timeout')), 500)
      ),
    ])
    return true
  } catch {
    return false
  }
}
