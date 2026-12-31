import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/instrument-sans/400.css'
import '@fontsource/instrument-sans/500.css'
import '@fontsource/instrument-sans/600.css'
import './styles.css'
import App from './App'
import { applyTheme, initialTheme } from './theme'

applyTheme(initialTheme())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  })
}

// When a new version of Talk is deployed, offer a one-click reload
// (an open tab otherwise keeps running the old code until it is refreshed).
if (import.meta.env.PROD) {
  const current = (document.querySelector('script[type="module"][src]') as HTMLScriptElement | null)?.src
  let shown = false
  const check = async () => {
    if (shown || !current || document.visibilityState !== 'visible') return
    try {
      const html = await (await fetch('/', { cache: 'no-store' })).text()
      const m = html.match(/<script[^>]+type="module"[^>]+src="([^"]+)"/)
      if (!m || new URL(m[1], location.href).href === current) return
      shown = true
      const bar = document.createElement('div')
      bar.className = 'update-bar'
      bar.innerHTML = '<span>A new version of Talk is ready.</span><button type="button">Reload</button>'
      bar.querySelector('button')!.addEventListener('click', () => location.reload())
      document.body.appendChild(bar)
    } catch {
      /* offline: try again later */
    }
  }
  document.addEventListener('visibilitychange', check)
  window.setInterval(check, 5 * 60 * 1000)
}
