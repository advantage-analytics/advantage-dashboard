-- A player's opened reports never name a match hidden from them.
--
-- The seed in 20261223025628_match_report_views.sql wrote a row for every
-- member of a program against every match of it, whatever their role. A player
-- cannot read the program's scouting film, nor a match the team holds from its
-- players, but could read those matches' ids off their own rows here.
--
-- Deleting those rows is enough. The insert policy takes only a match the
-- caller can read (visible_match_ids()), so no new one can appear. The SELECT
-- policy is left as it is: asking visible_match_ids() there too measured 53 ms
-- against 8 ms, on every load of the Matches list, to hide only the id of a
-- match the person had themselves opened before it was held.
--
-- Should a held match be released, it simply shows as unopened. Safe to run
-- twice.

delete from public.match_report_views v
 using public.matches m, public.program_members pm
 where m.id = v.match_id
   and pm.program_id = m.program_id
   and pm.user_id = v.user_id
   and pm.role = 'player'
   and (
     m.scouting
     or exists (
       select 1 from public.match_player_settings s
        where s.match_id = m.id and s.held_from_players
     )
   );
