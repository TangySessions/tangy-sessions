// The ONE definition of the site's HTTP response headers and cache rules.
// scripts/generate-host-config.mjs writes it into every host's config:
//   customHttp.yml                                   AWS Amplify Hosting
//   deploy/aws/cloudfront-response-headers-policy.json   S3 + CloudFront
//   vercel.json, public/staticwebapp.config.json     legacy Vercel / Azure
// Edit here, run `node scripts/generate-host-config.mjs`, commit the results.
// scripts/test-security-headers.mjs fails if a host file is out of date.

// AWS region of the CloudWatch RUM app monitor and its Cognito identity pool.
// Must match VITE_AWS_RUM_REGION (docs/AWS_DEPLOYMENT.md).
export const AWS_RUM_REGION = 'ap-south-1';

export const CSP_DIRECTIVES = {
  'default-src': ["'self'"],
  'script-src': ["'self'", 'https://checkout.razorpay.com'],
  'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
  'font-src': ["'self'", 'data:', 'https://fonts.gstatic.com'],
  'img-src': ["'self'", 'data:', 'blob:', 'https:'],
  'media-src': ["'self'", 'blob:', 'https:'],
  'connect-src': [
    "'self'",
    'https://*.supabase.co', 'wss://*.supabase.co',
    'https://*.razorpay.com',
    // Sentry error reports (all ingest regions).
    'https://*.ingest.sentry.io', 'https://*.ingest.us.sentry.io', 'https://*.ingest.de.sentry.io',
    // CloudWatch RUM: events, plus the Cognito guest credentials that sign them.
    `https://dataplane.rum.${AWS_RUM_REGION}.amazonaws.com`,
    `https://cognito-identity.${AWS_RUM_REGION}.amazonaws.com`,
    `https://sts.${AWS_RUM_REGION}.amazonaws.com`,
  ],
  'frame-src': ['https://*.razorpay.com', 'https://www.youtube-nocookie.com', 'https://player.vimeo.com'],
  'worker-src': ["'self'", 'blob:'],
  'manifest-src': ["'self'"],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
  'frame-ancestors': ["'none'"],
  'upgrade-insecure-requests': [],
};

export const CSP = Object.entries(CSP_DIRECTIVES).map(([k, v]) => [k, ...v].join(' ')).join('; ');

export const HSTS_MAX_AGE = 63072000;

export const SECURITY_HEADERS = {
  'Content-Security-Policy': CSP,
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(), usb=(), payment=(self "https://api.razorpay.com" "https://checkout.razorpay.com")',
  'Strict-Transport-Security': `max-age=${HSTS_MAX_AGE}; includeSubDomains`,
};

// Cache-Control by path. Order matters for hosts that take the first match.
// _app/ holds Vite's content-hashed bundles: safe to cache for a year.
// Everything else can change without its name changing.
export const CACHE_RULES = [
  { pattern: '_app/**', s3Prefix: '_app/', value: 'public, max-age=31536000, immutable' },
  { pattern: 'media/**', s3Prefix: 'media/', value: 'public, max-age=604800' },
  { pattern: 'assets/**', s3Prefix: 'assets/', value: 'public, max-age=604800' },
  { pattern: 'textures/**', s3Prefix: 'textures/', value: 'public, max-age=604800' },
  { pattern: 'icons/**', s3Prefix: 'icons/', value: 'public, max-age=86400' },
];
// HTML, manifest, sitemap, robots and anything unlisted: always revalidate,
// so a deployment is visible on the next page load.
export const DEFAULT_CACHE = 'public, max-age=0, must-revalidate';
