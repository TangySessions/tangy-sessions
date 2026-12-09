import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/globals.css'
import App from './App.jsx'
import { AppErrorBoundary } from './components/AppErrorBoundary.jsx'
import { clearChunkReloadFlag, reloadOnceForNewVersion } from './monitoring/chunkReload'
import { reportError, startMonitoring } from './monitoring'

startMonitoring()

// A lazy page's chunk (or its CSS) failed to load: usually a tab left open
// across a deployment. Vite fires this before the import rejects.
window.addEventListener('vite:preloadError', (event) => {
  if (reloadOnceForNewVersion()) event.preventDefault()
})

createRoot(document.getElementById('root'), {
  // Errors an error boundary handled (AppErrorBoundary reports its own).
  onCaughtError: (error, info) => {
    console.error(error)
    if (!(info?.errorBoundary instanceof AppErrorBoundary)) {
      reportError(error, { componentStack: info?.componentStack?.slice(0, 2000) })
    }
  },
}).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
)

// The app started, so a later chunk error is a new deployment, not a loop.
window.setTimeout(clearChunkReloadFlag, 10000)
