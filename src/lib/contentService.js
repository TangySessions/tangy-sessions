// Public + admin access to the CMS tables (migration 0028). RLS decides what
// each caller sees: visitors get published items only; content editors see
// drafts. Nothing here grants access.
import { supabase, isSupabaseConfigured } from './supabaseClient';

const offline = { data: null, error: new Error('Supabase is not configured.') };

export const TV_FIELDS = 'id, slug, title, description, video_url, thumbnail_url, duration_seconds, category, event_id, in_player, featured, sort_order, status, published_at, updated_at';
export const DIARY_FIELDS = 'id, slug, title, excerpt, body, cover_url, location, author_name, tags, event_id, seo_description, status, published_at, updated_at';
export const ALBUM_FIELDS = 'id, slug, title, description, cover_url, event_id, taken_on, sort_order, status, published_at, updated_at';

export const content = {
  // Tangy TV --------------------------------------------------------------
  // For visitors RLS returns published videos only; editors also see drafts,
  // so public callers filter on status explicitly.
  listTv: ({ publicOnly = true } = {}) => {
    if (!isSupabaseConfigured) return Promise.resolve(offline);
    let q = supabase.from('tv_videos').select(TV_FIELDS).order('sort_order').order('published_at', { ascending: false });
    if (publicOnly) q = q.eq('status', 'published').lte('published_at', new Date().toISOString());
    return q;
  },
  getTv: (slug) => (isSupabaseConfigured
    ? supabase.from('tv_videos').select(TV_FIELDS).eq('slug', slug).eq('status', 'published').maybeSingle()
    : Promise.resolve(offline)),

  // Diary --------------------------------------------------------------------
  listDiary: ({ publicOnly = true } = {}) => {
    if (!isSupabaseConfigured) return Promise.resolve(offline);
    let q = supabase.from('diary_posts').select(DIARY_FIELDS).order('published_at', { ascending: false, nullsFirst: true });
    if (publicOnly) q = q.eq('status', 'published').lte('published_at', new Date().toISOString());
    return q;
  },
  getDiary: (slug) => (isSupabaseConfigured
    ? supabase.from('diary_posts').select(DIARY_FIELDS).eq('slug', slug).eq('status', 'published').maybeSingle()
    : Promise.resolve(offline)),

  // Gallery ------------------------------------------------------------------
  listAlbums: ({ publicOnly = true } = {}) => {
    if (!isSupabaseConfigured) return Promise.resolve(offline);
    let q = supabase.from('gallery_albums').select(`${ALBUM_FIELDS}, gallery_photos(count)`).order('sort_order').order('taken_on', { ascending: false });
    if (publicOnly) q = q.eq('status', 'published').lte('published_at', new Date().toISOString());
    return q;
  },
  getAlbum: (slug) => (isSupabaseConfigured
    ? supabase.from('gallery_albums').select(`${ALBUM_FIELDS}, gallery_photos(id, image_url, caption, alt_text, credit, sort_order)`)
      .eq('slug', slug).eq('status', 'published').order('sort_order', { referencedTable: 'gallery_photos' }).maybeSingle()
    : Promise.resolve(offline)),
  // A handful of recent published photos for home/section previews.
  recentPhotos: async (limit = 10) => {
    if (!isSupabaseConfigured) return offline;
    const { data, error } = await supabase.from('gallery_photos')
      .select('id, image_url, caption, alt_text, sort_order, gallery_albums!inner(slug, title, status)')
      .eq('gallery_albums.status', 'published').order('sort_order').limit(limit);
    return { data: data ? (await withResolvedMedia(data, ['image_url'])).filter((p) => p.image_url) : data, error };
  },

  // Artists ------------------------------------------------------------------
  getArtist: async (slug) => {
    if (!isSupabaseConfigured) return offline;
    const { data, error } = await supabase.from('public_artists').select('*').eq('slug', slug).maybeSingle();
    // Uploaded images are stored as private /storage/... references; sign them.
    return { data: data ? (await withResolvedMedia([data], ['avatar_url', 'cover_url']))[0] : data, error };
  },
  listArtists: (limit = 50) => (isSupabaseConfigured
    ? supabase.from('public_artists').select('id, slug, name, stage_name, genre, city, avatar_url, bio').order('applied_at', { ascending: false }).limit(limit)
    : Promise.resolve(offline)),
  artistSessions: async (artistId) => {
    if (!isSupabaseConfigured) return offline;
    const { data, error } = await supabase.from('event_artists')
      .select('events!inner(id, slug, name, event_date, venue, status)').eq('artist_id', artistId);
    return { data: (data || []).map((r) => r.events).sort((a, b) => b.event_date.localeCompare(a.event_date)), error };
  },

  listPartners: async () => {
    if (!isSupabaseConfigured) return offline;
    const { data, error } = await supabase.from('public_partners').select('kind, slug, name, tagline, city, capacity, avatar_url').order('name').limit(200);
    return { data: data ? await withResolvedMedia(data, ['avatar_url']) : data, error };
  },
  // A sponsor's or venue's public page (public_partners, 0047): listed only
  // when the partner opted in and Tangy approved the partnership.
  getPartner: async (kind, slug) => {
    if (!isSupabaseConfigured) return offline;
    const { data, error } = await supabase.from('public_partners').select('*').eq('kind', kind).eq('slug', slug).maybeSingle();
    return { data: data ? (await withResolvedMedia([data], ['avatar_url', 'cover_url']))[0] : data, error };
  },

  // Media the artist chose to show and Tangy approved (public_artist_media,
  // 0046). Files stay in the private artist-media bucket; each gets a
  // one-hour signed URL, which the storage policy allows for exactly these.
  artistMedia: async (artistId) => {
    if (!isSupabaseConfigured) return offline;
    const { data, error } = await supabase.from('public_artist_media')
      .select('id, title, description, media_type, mime_type, kind, taken_on, storage_path, profile_order, created_at')
      .eq('artist_id', artistId)
      .order('profile_order', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(24);
    if (error || !data?.length) return { data: data || [], error };
    const { data: signed } = await supabase.storage.from('artist-media').createSignedUrls(data.map((m) => m.storage_path), 3600);
    const urls = Object.fromEntries((signed || []).filter((x) => x.signedUrl).map((x) => [x.path, x.signedUrl]));
    return { data: data.map((m) => ({ ...m, url: urls[m.storage_path] || null })).filter((m) => m.url), error: null };
  },

  // Approved artists who performed at any of these events (patron profile).
  artistsForEvents: async (eventIds) => {
    if (!isSupabaseConfigured || !eventIds?.length) return { data: [], error: null };
    const { data: links, error } = await supabase.from('event_artists').select('artist_id, event_id').in('event_id', eventIds);
    if (error) return { data: [], error };
    const counts = {};
    for (const l of links || []) counts[l.artist_id] = (counts[l.artist_id] || 0) + 1;
    const ids = Object.keys(counts);
    if (!ids.length) return { data: [], error: null };
    const { data, error: e2 } = await supabase.from('public_artists').select('id, slug, name, genre, avatar_url').in('id', ids);
    const rows = await withResolvedMedia(data || [], ['avatar_url']);
    return { data: rows.map((a) => ({ ...a, times: counts[a.id] })).sort((a, b) => b.times - a.times || a.name.localeCompare(b.name)), error: e2 };
  },

  // Admin writes (RLS + content_guard_publish enforce permissions) ---------------
  save: (table, row) => {
    const { id, ...fields } = row;
    return id
      ? supabase.from(table).update(fields).eq('id', id).select().single()
      : supabase.from(table).insert(fields).select().single();
  },
  remove: (table, id) => supabase.from(table).delete().eq('id', id),

  // Uploads go to the PRIVATE content-media bucket (0029). The stored value is
  // a site-relative reference, /storage/content-media/<path>; pages turn it
  // into a short-lived signed URL (resolveMedia). The database only signs a
  // file for content editors, or for anyone once the content using it is
  // published — drafts' files stay private.
  upload: async (area, file) => {
    const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '');
    const path = `${area}/${crypto.randomUUID()}/${Date.now()}.${ext}`;
    const { error } = await supabase.storage.from('content-media').upload(path, file, { contentType: file.type, upsert: false });
    if (error) return { error };
    return { url: `${MEDIA_PREFIX}${path}`, path };
  },
};

export const MEDIA_PREFIX = '/storage/content-media/';
export const isStoredMedia = (url) => typeof url === 'string' && url.startsWith(MEDIA_PREFIX);
const signed = new Map();   // path -> { url, until }

// Turns stored media references into URLs a browser can load. Plain site
// paths (/media/...) and https links pass through unchanged. Files the
// caller may not see resolve to null.
export async function resolveMedia(urls) {
  const list = [...new Set((urls || []).filter(isStoredMedia))];
  const now = Date.now();
  const missing = list.map((u) => u.slice(MEDIA_PREFIX.length)).filter((p) => !(signed.get(p)?.until > now + 60_000));
  if (missing.length && isSupabaseConfigured) {
    const { data } = await supabase.storage.from('content-media').createSignedUrls(missing, 3600);
    (data || []).forEach((d) => { if (d.signedUrl && !d.error) signed.set(d.path, { url: d.signedUrl, until: now + 3_500_000 }); });
  }
  return (url) => (isStoredMedia(url) ? signed.get(url.slice(MEDIA_PREFIX.length))?.url || null : url || null);
}

export function slugify(text) {
  return String(text || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
}

// Postgres / RLS errors from content writes → words for editors.
export function contentErrorMessage(error) {
  const msg = error?.message || '';
  if (/permission to publish/i.test(msg)) return 'You can save drafts, but publishing needs the content.publish permission.';
  if (/duplicate key.*slug/i.test(msg)) return 'That URL slug is already used — choose another.';
  if (/row-level security|permission denied/i.test(msg)) return 'You do not have permission to make this change.';
  if (/_slug_check|slug/i.test(msg) && /check constraint/i.test(msg)) return 'The slug may only contain lowercase letters, numbers and hyphens.';
  if (/_url_check|video_url|image_url|cover_url|thumbnail_url/i.test(msg)) return 'Links must start with https:// or be a path on this site (/…).';
  if (/alt_text/i.test(msg)) return 'Every photo needs a short description (alt text).';
  if (/title_check/i.test(msg)) return 'A title is required.';
  return msg || 'Could not save — please try again.';
}

// Replaces the given URL fields on each row with loadable URLs (one signing
// request for the whole batch). Rows whose media the caller may not see get
// null for that field.
export async function withResolvedMedia(rows, fields) {
  const list = rows || [];
  const get = await resolveMedia(list.flatMap((r) => fields.map((f) => r?.[f])));
  return list.map((r) => (r ? { ...r, ...Object.fromEntries(fields.map((f) => [f, get(r[f])])) } : r));
}
