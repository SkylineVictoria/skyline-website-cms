import { openRto, type RtoState } from './lib/rto'

/**
 * MULTI-TENANT: which organisation this web address belongs to is settled before anything else of the app is loaded, so no screen, text or setting of
 * another organisation is ever shown. An address the server does not know opens nothing.
 */
const SAY: Record<Exclude<RtoState, 'ready'>, [string, string]> = {
  unknown: ['This web address is not set up', 'Check the address you typed. If it is right, ask your organisation for its web address.'],
  inactive: ['This organisation is paused', 'Nobody can sign in at the moment. Nothing has been deleted. Please contact your organisation.'],
  offline: ['We could not connect', 'Check your internet connection. We keep trying.'],
}
let stopped = false
function stop(state: RtoState) {
  if (state === 'ready') return
  stopped = true
  const root = document.getElementById('root')
  if (root && state !== 'offline') root.remove()
  let boot = document.getElementById('boot')
  if (!boot) { boot = document.createElement('div'); boot.id = 'boot'; document.body.appendChild(boot) }
  boot.classList.remove('boot-hide')
  const [title, text] = SAY[state]
  document.title = title
  const h = document.createElement('p'), p = document.createElement('p')
  h.className = 'boot-name'; h.textContent = title; h.setAttribute('role', 'alert')
  p.style.cssText = 'margin:0;max-width:30rem;padding:0 1.5rem;text-align:center;font-size:14px;line-height:1.5'; p.textContent = text
  boot.replaceChildren(h, p)
}

async function begin() {
  const boot = document.getElementById('boot')?.cloneNode(true)
  for (;;) {
    const state = await openRto(stop)
    if (state === 'ready') break
    stop(state)
    if (state !== 'offline') return
    await new Promise((resolve) => { window.setTimeout(resolve, 5000) })
  }
  if (stopped) { const shown = document.getElementById('boot'); if (shown && boot) shown.replaceWith(boot); stopped = false }
  // The app itself did not arrive (a dropped connection, or a new version was just published): say so and open the page again by itself.
  try { await import('./start') } catch { stop('offline'); window.setTimeout(() => { window.location.reload() }, 5000) }
}
void begin()
