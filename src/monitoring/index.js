// Error monitoring (Sentry) and real-user analytics (Amazon CloudWatch RUM).
// Both are optional and configured at build time (src/monitoring/config.js).
// They load after the page, in their own chunks, so they never delay the
// first render; errors reported before they finish loading are queued.
import { SENTRY, RUM } from './config';

const pending = [];
let sentry = null;
let rum = null;

export function startMonitoring() {
  if (SENTRY) {
    import('./sentry.js')
      .then((m) => {
        sentry = m.start(SENTRY);
        pending.splice(0).forEach(([error, context]) => sentry.captureException(error, context));
      })
      .catch(() => { /* monitoring must never break the site */ });
  }
  if (RUM) {
    import('./rum.js')
      .then((m) => { rum = m.start(RUM); })
      .catch(() => {});
  }
}

/** Report an error that was caught (error boundary, failed action). */
export function reportError(error, context) {
  if (!SENTRY && !RUM) return;
  if (sentry) sentry.captureException(error, context);
  else if (SENTRY && pending.length < 20) pending.push([error, context]);
  if (rum) rum.recordError(error);
}

export const monitoringEnabled = { sentry: Boolean(SENTRY), rum: Boolean(RUM) };
