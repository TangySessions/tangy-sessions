import { useMediaSrc } from '../../hooks/useContent';

// <img>/<video> for content media: stored references (private bucket, 0029)
// are swapped for short-lived signed URLs; ordinary paths pass through.
// While resolving (or if the viewer may not see the file) a neutral box is
// shown instead of a broken image.
// Content images load lazily and decode off the main thread unless a caller
// says otherwise (e.g. loading="eager" for an image at the top of a page).
export const MediaImg = ({ src, alt = '', className = '', ...rest }) => {
  const url = useMediaSrc(src);
  if (!url) return <span aria-hidden="true" className={`block bg-black/20 ${className}`} />;
  return <img src={url} alt={alt} className={className} loading="lazy" decoding="async" {...rest} />;
};

export const MediaVideo = ({ src, poster, className = '', children, ...rest }) => {
  const url = useMediaSrc(src);
  const posterUrl = useMediaSrc(poster);
  if (!url) return <span aria-hidden="true" className={`block bg-black ${className}`} />;
  // preload="metadata": fetch only size/duration until the visitor presses play
  // (callers that autoplay can pass preload="auto").
  return <video src={url.startsWith('/') ? encodeURI(url) : url} poster={posterUrl || undefined} className={className} preload="metadata" playsInline {...rest}>{children}</video>;
};
