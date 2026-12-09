// Monitoring settings, read from the build environment (see .env.example and
// docs/AWS_DEPLOYMENT.md). Each value is read by its full static name so Vite
// inlines only these (never the whole import.meta.env object; see
// src/config/launch.js). Unset → that tool is never loaded: its code sits in
// its own chunk (dist/_app/sentry-*.js, rum-*.js) that no page requests.
let env = {};
try {
  env = {
    sentryDsn: import.meta.env.VITE_SENTRY_DSN,
    sentryEnvironment: import.meta.env.VITE_SENTRY_ENVIRONMENT,
    rumAppMonitorId: import.meta.env.VITE_AWS_RUM_APP_MONITOR_ID,
    rumRegion: import.meta.env.VITE_AWS_RUM_REGION,
    rumIdentityPoolId: import.meta.env.VITE_AWS_RUM_IDENTITY_POOL_ID,
    rumGuestRoleArn: import.meta.env.VITE_AWS_RUM_GUEST_ROLE_ARN,
    rumSampleRate: import.meta.env.VITE_AWS_RUM_SESSION_SAMPLE_RATE,
    monitorInDev: import.meta.env.VITE_MONITORING_IN_DEV,
    dev: import.meta.env.DEV,
  };
} catch {
  // Node (tests): nothing configured.
}

const str = (v) => (typeof v === 'string' ? v.trim() : '');
const SENTRY_DSN_RE = /^https:\/\/[0-9a-f]+@[a-z0-9.-]+\.sentry\.io\/\d+$/i;
const REGION_RE = /^[a-z]{2}(-gov)?-[a-z]+-\d$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The dev server stays quiet unless VITE_MONITORING_IN_DEV=true.
const active = !env.dev || env.monitorInDev === 'true';

export const SENTRY = (() => {
  const dsn = str(env.sentryDsn);
  if (!active || !SENTRY_DSN_RE.test(dsn)) return null;
  return {
    dsn,
    environment: str(env.sentryEnvironment) || (typeof __TANGY_DEPLOY_TARGET__ !== 'undefined' ? __TANGY_DEPLOY_TARGET__ : 'production'),
    release: typeof __TANGY_RELEASE__ !== 'undefined' ? __TANGY_RELEASE__ : undefined,
  };
})();

export const RUM = (() => {
  const appMonitorId = str(env.rumAppMonitorId);
  const region = str(env.rumRegion);
  const identityPoolId = str(env.rumIdentityPoolId);
  if (!active || !UUID_RE.test(appMonitorId) || !REGION_RE.test(region) || !identityPoolId.startsWith(`${region}:`)) return null;
  const rate = Number.parseFloat(str(env.rumSampleRate));
  return {
    appMonitorId,
    region,
    identityPoolId,
    guestRoleArn: str(env.rumGuestRoleArn) || undefined,
    sessionSampleRate: Number.isFinite(rate) && rate >= 0 && rate <= 1 ? rate : 1,
    release: typeof __TANGY_RELEASE__ !== 'undefined' ? __TANGY_RELEASE__ : '0.0.0',
  };
})();

/** Drop query string and hash: they can carry emails, tokens or invite codes. */
export function stripQuery(url) {
  if (typeof url !== 'string') return url;
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}
