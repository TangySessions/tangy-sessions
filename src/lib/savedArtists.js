import { supabase, isSupabaseConfigured } from './supabaseClient';
import { withResolvedMedia } from './contentService';

// A patron's saved artists (saved_artists, 0046). RLS keeps each list private
// to its owner; user_id defaults to the signed-in account on insert.
export const savedArtists = {
  isSaved: async (artistId) => {
    if (!isSupabaseConfigured) return false;
    const { data, error } = await supabase.from('saved_artists').select('artist_id').eq('artist_id', artistId).maybeSingle();
    if (error) throw error;
    return !!data;
  },
  save: async (artistId) => {
    const { error } = await supabase.from('saved_artists').insert({ artist_id: artistId });
    if (error && error.code !== '23505') throw error; // already saved is fine
  },
  unsave: async (artistId) => {
    const { error } = await supabase.from('saved_artists').delete().eq('artist_id', artistId);
    if (error) throw error;
  },
  // The list with public artist details, newest first.
  list: async () => {
    if (!isSupabaseConfigured) return [];
    const { data: rows, error } = await supabase.from('saved_artists').select('artist_id, created_at').order('created_at', { ascending: false });
    if (error) throw error;
    if (!rows?.length) return [];
    const { data: artists, error: e2 } = await supabase.from('public_artists').select('id, slug, name, genre, city, avatar_url').in('id', rows.map((r) => r.artist_id));
    if (e2) throw e2;
    const byId = Object.fromEntries((await withResolvedMedia(artists || [], ['avatar_url'])).map((a) => [a.id, a]));
    // An artist who is no longer approved drops out of public_artists, so of the list.
    return rows.map((r) => byId[r.artist_id] && { ...byId[r.artist_id], saved_at: r.created_at }).filter(Boolean);
  },
};
