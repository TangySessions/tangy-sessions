import { useEffect } from 'react';
import {
  SITE_NAME, SITE_URL, DEFAULT_DESCRIPTION, DEFAULT_OG_IMAGE,
  OG_IMAGE_WIDTH, OG_IMAGE_HEIGHT, OG_IMAGE_ALT,
} from '../config/site';

function setMeta(attr, key, content) {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (content == null) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function setCanonical(href) {
  let el = document.head.querySelector('link[rel="canonical"]');
  if (!href) {
    el?.remove();
    return;
  }
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

// Absolute URL on the public site for a path or URL (storage URLs stay as they are).
const absolute = (pathOrUrl) => new URL(pathOrUrl, `${SITE_URL}/`).href;

// Per-page <title>, description, canonical link and social preview tags for
// the SPA. Crawlers that run JavaScript (Google, Bing) read these. Link
// preview bots (WhatsApp, Instagram, X, LinkedIn, Slack) don't run it: they
// read the pre-rendered head written at build time for the routes in
// src/config/seoRoutes.js, or index.html's defaults.
export function usePageMeta({ title, description, image, noindex = false } = {}) {
  useEffect(() => {
    const fullTitle = title ? `${title} · ${SITE_NAME}` : `${SITE_NAME} — Hyderabad`;
    const desc = (description || DEFAULT_DESCRIPTION).replace(/\s+/g, ' ').trim().slice(0, 200);
    // Query strings and hashes never make a different page.
    const url = `${SITE_URL}${window.location.pathname.replace(/\/+$/, '') || '/'}`;
    const img = image ? absolute(image) : absolute(DEFAULT_OG_IMAGE);
    const isDefaultImage = !image;

    document.title = fullTitle;
    setMeta('name', 'description', desc);
    setMeta('name', 'robots', noindex ? 'noindex' : 'index,follow');
    setCanonical(noindex ? null : url);

    setMeta('property', 'og:site_name', SITE_NAME);
    setMeta('property', 'og:type', 'website');
    setMeta('property', 'og:title', fullTitle);
    setMeta('property', 'og:description', desc);
    setMeta('property', 'og:url', url);
    setMeta('property', 'og:image', img);
    setMeta('property', 'og:image:width', isDefaultImage ? String(OG_IMAGE_WIDTH) : null);
    setMeta('property', 'og:image:height', isDefaultImage ? String(OG_IMAGE_HEIGHT) : null);
    setMeta('property', 'og:image:alt', isDefaultImage ? OG_IMAGE_ALT : title || SITE_NAME);

    setMeta('name', 'twitter:card', 'summary_large_image');
    setMeta('name', 'twitter:title', fullTitle);
    setMeta('name', 'twitter:description', desc);
    setMeta('name', 'twitter:image', img);
  }, [title, description, image, noindex]);
}
