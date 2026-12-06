// CloudFront Function (runtime cloudfront-js-2.0), viewer-request event, on the
// distribution's default behaviour. Serves the pre-rendered page heads:
//   /about   → /about/index.html
//   /about/  → /about/index.html
// Files with an extension (/_app/x.js, /og-image.jpg, /sitemap.xml) pass through.
// A path with no pre-rendered page (/diary/some-post) is not in the bucket:
// S3 answers 403/404 and the distribution's custom error responses serve
// /index.html with status 200, where the app's router takes over.
// See docs/AWS_DEPLOYMENT.md.
// CloudFront calls `handler` by name.
// eslint-disable-next-line no-unused-vars
function handler(event) {
  var request = event.request;
  var uri = request.uri;
  if (uri.endsWith('/')) {
    request.uri = uri + 'index.html';
  } else {
    var last = uri.substring(uri.lastIndexOf('/') + 1);
    if (last.indexOf('.') === -1) request.uri = uri + '/index.html';
  }
  return request;
}
