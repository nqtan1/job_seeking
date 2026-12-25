import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { currentLang, loadLang } from './i18n'
import { initAppCheck } from './lib/app-check'
import { initSentry } from './lib/sentry'
import { watchStaleFiles } from './lib/stale'

watchStaleFiles()
void initSentry()
initAppCheck()
// Wake a scaled-to-zero API now, in parallel with the app loading and the sign-in, instead of
// on the first authenticated request (a cold start takes ~14 s). Cheap, public, ignored on error.
fetch('/api/ping', { cache: 'no-store' }).catch(() => {})

// The active language's messages before the first paint (English is in the bundle; on a failed
// load, English fills in).
void loadLang(currentLang())
  .catch(() => {})
  .then(() =>
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App />
      </StrictMode>,
    ),
  )
