// Sentry error monitoring (loaded only when VITE_SENTRY_DSN is set).
// Errors only: no performance tracing (it would add sentry-trace/baggage
// headers to Supabase and Edge Function requests, which their CORS rules
// don't allow), no session replay, no user IP or cookies.
import * as Sentry from '@sentry/react';
import { stripQuery } from './config';

export function start({ dsn, environment, release }) {
  Sentry.init({
    dsn,
    environment,
    release,
    sendDefaultPii: false,
    tracesSampleRate: 0,
    // Noise a visitor can't act on and we can't fix.
    ignoreErrors: [
      'ResizeObserver loop limit exceeded',
      'ResizeObserver loop completed with undelivered notifications',
      /^AbortError/,
      'Non-Error promise rejection captured',
    ],
    denyUrls: [/^chrome-extension:\/\//, /^moz-extension:\/\//, /^safari-(web-)?extension:\/\//],
    beforeBreadcrumb(crumb) {
      if (crumb.data?.url) crumb.data.url = stripQuery(crumb.data.url);
      if (crumb.data?.from) crumb.data.from = stripQuery(crumb.data.from);
      if (crumb.data?.to) crumb.data.to = stripQuery(crumb.data.to);
      // Console output can echo form values; keep warnings and errors only.
      if (crumb.category === 'console' && !['warning', 'error'].includes(crumb.level)) return null;
      return crumb;
    },
    beforeSend(event) {
      if (event.request?.url) event.request.url = stripQuery(event.request.url);
      if (event.request) {
        delete event.request.query_string;
        delete event.request.cookies;
      }
      delete event.user;
      return event;
    },
  });
  return {
    captureException: (error, context) => Sentry.captureException(error, context ? { extra: context } : undefined),
  };
}
