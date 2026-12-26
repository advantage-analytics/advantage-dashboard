-- Nobody signed in reads or writes match_playlist_notes.
--
-- The replies under a playlist's message (20261225161204) were taken out of the
-- app: a cover holds one text, and talk about points is on the points. The
-- grants stayed, and the policies let in a match's creator, so somebody removed
-- from a team could still read and post on the playlists of a match they had
-- uploaded, straight through the API. The table stays for the functions that
-- count it (match_playlist_people, match_news, match_note_readers): they run as
-- its owner and need no grant.
--
-- Rollback: grant select, delete on public.match_playlist_notes to
-- authenticated; grant insert (playlist_id, body) on
-- public.match_playlist_notes to authenticated;

revoke all on public.match_playlist_notes from authenticated;
-- A table revoke leaves a grant on single columns standing.
revoke insert (playlist_id, body) on public.match_playlist_notes from authenticated;

comment on table public.match_playlist_notes is
  'Replies under a playlist''s one message. Not used by the app; closed to signed-in users.';
