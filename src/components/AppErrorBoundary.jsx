import { Component } from 'react';
import { reportError } from '../monitoring';
import { isChunkLoadError, reloadOnceForNewVersion } from '../monitoring/chunkReload';
import { COMING_SOON_EMAIL } from '../config/launch';

// Last line of defence: any render error shows this screen instead of a blank
// page, and is reported to monitoring (src/monitoring) when it is configured.
export class AppErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    if (isChunkLoadError(error) && reloadOnceForNewVersion()) return;
    reportError(error, { componentStack: info?.componentStack?.slice(0, 2000) });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const updated = isChunkLoadError(error);
    return (
      <main
        role="alert"
        data-app-error
        style={{
          minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          gap: 20, padding: '24px 16px', textAlign: 'center', background: '#181614', color: '#E7D5A4',
          fontFamily: '"DM Sans", system-ui, sans-serif',
        }}
      >
        <span style={{ fontFamily: '"DM Mono", monospace', fontSize: 12, letterSpacing: '0.3em', color: '#C99A2E', textTransform: 'uppercase' }}>
          {updated ? 'New version available' : 'Something went wrong'}
        </span>
        <h1 style={{ fontFamily: 'Anton, Impact, sans-serif', fontSize: 'clamp(2rem, 8vw, 3.5rem)', margin: 0, textTransform: 'uppercase', letterSpacing: '0.02em' }}>
          {updated ? 'Tangy Sessions has been updated' : 'This page didn’t load'}
        </h1>
        <p style={{ maxWidth: 440, margin: 0, fontSize: 15, lineHeight: 1.6, color: 'rgba(231,213,164,0.8)' }}>
          {updated
            ? 'Reload to get the latest version of the site.'
            : <>Please reload and try again. If it keeps happening, write to <a href={`mailto:${COMING_SOON_EMAIL}`} style={{ color: '#C99A2E' }}>{COMING_SOON_EMAIL}</a>.</>}
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'center' }}>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{ minHeight: 44, padding: '0 20px', background: '#C99A2E', color: '#11100C', border: '2px solid #C99A2E', fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', cursor: 'pointer' }}
          >
            Reload
          </button>
          <a
            href="/"
            style={{ minHeight: 44, display: 'inline-flex', alignItems: 'center', padding: '0 20px', border: '2px solid #C99A2E', color: '#E7D5A4', fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', textDecoration: 'none' }}
          >
            Home page
          </a>
        </div>
      </main>
    );
  }
}
