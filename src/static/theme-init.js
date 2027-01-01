// Runs before first paint, so a saved theme never flashes
try {
  const theme = JSON.parse(localStorage.getItem('livecal:theme'))
  if (theme === 'light' || theme === 'dark') {
    document.documentElement.dataset.theme = theme
  }
} catch {
  // Fall back to the system theme
}
