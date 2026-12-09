// Amazon CloudWatch RUM: page views, Core Web Vitals and JavaScript errors
// (loaded only when the VITE_AWS_RUM_* values are set). No cookies: each page
// load is its own anonymous session. HTTP request and resource URLs are not
// recorded, since Supabase query strings can contain personal data.
import { AwsRum } from 'aws-rum-web';

export function start({ appMonitorId, region, identityPoolId, guestRoleArn, sessionSampleRate, release }) {
  const rum = new AwsRum(appMonitorId, release, region, {
    sessionSampleRate,
    identityPoolId,
    guestRoleArn,
    endpoint: `https://dataplane.rum.${region}.amazonaws.com`,
    telemetries: ['performance', 'errors'],
    allowCookies: false,
    enableXRay: false,
    recordResourceUrl: false,
    pageIdFormat: 'PATH',
  });
  return {
    recordError: (error) => rum.recordError(error),
  };
}
