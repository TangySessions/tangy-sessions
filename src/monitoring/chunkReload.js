// After a new deployment, a tab opened before it may ask for a code chunk the
// host no longer has. One automatic reload fetches the new version; the flag
// stops a reload loop if the error is something else.
const RELOAD_KEY = 'tangy:chunk-reload';
const CHUNK_ERROR = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError|Loading (CSS )?chunk \d+ failed/i;

export function isChunkLoadError(error) {
  return CHUNK_ERROR.test(String(error?.message || error || ''));
}

export function reloadOnceForNewVersion() {
  try {
    if (sessionStorage.getItem(RELOAD_KEY)) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

// Called once the app has rendered: a later chunk error may reload again.
export function clearChunkReloadFlag() {
  try { sessionStorage.removeItem(RELOAD_KEY); } catch { /* storage blocked */ }
}
