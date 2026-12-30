import { StrictMode } from 'react'
import './i18n'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { loadBusinessRules } from './lib/businessRules'
import { expireDrafts } from './lib/assessment/autosave'
import { brandPage } from './lib/brandPage'
import { signOutForLink } from './lib/linkSignOut'
import { openedFromSwitcher } from './lib/organisationOpen'
import { startAutoUpdate } from './lib/autoUpdate'
import { appRouter } from './router'
import { startPhoneApp } from './lib/phoneApp'

brandPage()
void loadBusinessRules()
// assessment answers left in this browser (sign-in expired, tab closed) are kept 7 days at most
expireDrafts()

// After a release the old page files are gone: a tab opened before it cannot load the next page and stayed stuck on Loading.
// Reload once to pick up the new release (guarded so a real failure does not loop).
window.addEventListener('vite:preloadError', (event) => {
  const key = 'skyline-reloaded-for-release'
  if (sessionStorage.getItem(key)) return
  sessionStorage.setItem(key, String(Date.now()))
  event.preventDefault()
  window.location.reload()
})
window.addEventListener('load', () => { window.setTimeout(() => sessionStorage.removeItem('skyline-reloaded-for-release'), 10000) })

// AUTO-SWITCH (owner 2026-12-13): an open tab switches to a new release on the next move to another screen (src/lib/autoUpdate.ts).
startAutoUpdate((fn) => { appRouter.subscribe((state) => fn(state.location.pathname)) })

// PHONE-APP (owner 2026-12-19): installable on a phone's home screen (src/lib/phoneApp.ts, public/sw.js).
startPhoneApp()

// LINK-SIGNS-OUT (owner 2026-12-09): a page opened from an emailed link starts signed out (src/lib/linkSignOut.ts).
void signOutForLink().catch(() => undefined).then(openedFromSwitcher).catch(() => undefined).finally(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
})
