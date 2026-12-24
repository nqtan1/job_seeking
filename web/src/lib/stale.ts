const KEY = 'stale-files'

/** A page's file did not load: the site was released since this tab opened, or the browser kept a bad
 *  copy (assets are cached for a year, and a plain reload does not ask for them again). Fetch every
 *  file of the app afresh, then reload; once per tab and minute, so a real failure still shows. */
export async function refreshFiles() {
  try {
    if (Date.now() - Number(sessionStorage.getItem(KEY)) < 60_000) return
    sessionStorage.setItem(KEY, String(Date.now()))
  } catch {
    return // storage blocked: nothing would stop a loop of reloads
  }
  const files = performance
    .getEntriesByType('resource')
    .map((e) => e.name)
    .filter((url) => url.startsWith(`${window.location.origin}/assets/`))
  await Promise.allSettled([...new Set(files)].map((url) => fetch(url, { cache: 'reload' })))
  window.location.reload()
}

/** Vite's own event for a lazy page that failed to load. */
export const watchStaleFiles = () =>
  window.addEventListener('vite:preloadError', () => void refreshFiles())
