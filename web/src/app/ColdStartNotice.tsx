import { useEffect, useState, useSyncExternalStore } from 'react'
import { useT } from '@/i18n'
import { useMe } from '@/lib/me'

/** The API scales to zero: the first call after a quiet period can take ~15 s. Say so instead of
 *  leaving a blank screen, but only once it is actually slow. */
export function ColdStartNotice() {
  const tr = useT()
  const pending = useMe().isPending
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!pending) return
    const t = setTimeout(() => setSlow(true), 3000)
    return () => clearTimeout(t)
  }, [pending])
  if (!pending || !slow) return null
  return (
    <p role="status" className="border-b bg-muted px-4 py-2 text-sm text-muted-foreground">
      {tr('app.cold_start')}
    </p>
  )
}

const onNet = (cb: () => void) => {
  window.addEventListener('online', cb)
  window.addEventListener('offline', cb)
  return () => {
    window.removeEventListener('online', cb)
    window.removeEventListener('offline', cb)
  }
}

/** One quiet row while the browser is offline (every screen, no per-screen code). */
export function OfflineNotice() {
  const tr = useT()
  const online = useSyncExternalStore(onNet, () => navigator.onLine)
  if (online) return null
  return (
    <p
      role="status"
      className="border-b bg-muted px-4 py-2 text-center text-sm text-muted-foreground"
    >
      {tr('app.offline')}
    </p>
  )
}
