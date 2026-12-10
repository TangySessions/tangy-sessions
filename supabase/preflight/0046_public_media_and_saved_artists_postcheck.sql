-- READ-ONLY check AFTER applying 0046_public_media_and_saved_artists.sql —
-- ONE SELECT statement; it cannot change anything. Every row must show
-- ok = true; the last row is the verdict.
with checks(n, check_name, ok) as (values
  (1, 'artist_media.show_on_profile: boolean, not null, default false',
      exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'artist_media' and column_name = 'show_on_profile'
              and data_type = 'boolean' and is_nullable = 'NO' and column_default = 'false')),
  (2, 'artist_media.profile_order exists', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'artist_media' and column_name = 'profile_order')),
  (3, 'nothing is public yet (every file starts hidden)', (select count(*) from public.public_artist_media) = 0),
  (4, 'public_artist_media: anon and authenticated may SELECT', has_table_privilege('anon', 'public.public_artist_media', 'SELECT') and has_table_privilege('authenticated', 'public.public_artist_media', 'SELECT')),
  (5, 'public_artist_media: anon may not write', not has_table_privilege('anon', 'public.public_artist_media', 'INSERT') and not has_table_privilege('anon', 'public.public_artist_media', 'UPDATE') and not has_table_privilege('anon', 'public.public_artist_media', 'DELETE')),
  (6, 'public_artist_media has no review / internal columns', not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'public_artist_media'
      and column_name in ('review_note', 'reviewed_by', 'reviewed_at', 'event_id', 'file_size_bytes', 'show_on_profile', 'status'))),
  (7, 'is_public_artist_media(text): SECURITY DEFINER with a fixed search_path', exists (select 1 from pg_proc where oid = to_regprocedure('public.is_public_artist_media(text)') and prosecdef and proconfig::text like '%search_path%')),
  (8, 'is_public_artist_media(text) executable by anon (storage policy needs it)', has_function_privilege('anon', 'public.is_public_artist_media(text)', 'EXECUTE')),
  (9, 'storage policy "artist-media: public profile read" exists (SELECT, anon + authenticated)',
      exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'artist-media: public profile read' and cmd = 'SELECT')),
  (10, 'artist-media bucket is still PRIVATE', exists (select 1 from storage.buckets where id = 'artist-media' and not public)),
  (11, 'saved_artists: row-level security on', (select relrowsecurity from pg_class where oid = to_regclass('public.saved_artists'))),
  (12, 'saved_artists: 3 policies (own read, own add, own remove)', (select count(*) from pg_policies where schemaname = 'public' and tablename = 'saved_artists') = 3),
  (13, 'saved_artists: anon has no access', not has_table_privilege('anon', 'public.saved_artists', 'SELECT') and not has_table_privilege('anon', 'public.saved_artists', 'INSERT')),
  (14, 'saved_artists: authenticated may select, insert, delete (RLS limits to own rows)',
      has_table_privilege('authenticated', 'public.saved_artists', 'SELECT') and has_table_privilege('authenticated', 'public.saved_artists', 'INSERT') and has_table_privilege('authenticated', 'public.saved_artists', 'DELETE'))
)
select n, check_name, ok from checks
union all
select 99, case when bool_and(ok) then 'VERDICT: 0046 APPLIED CORRECTLY' else 'VERDICT: PROBLEM — see rows with ok = false' end, bool_and(ok) from checks
order by n;
