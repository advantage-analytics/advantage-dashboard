-- season_points: the points and shots of several matches in one read.
--
-- Why: the player profile's season (src/lib/data/player-season-server.ts)
-- read each analysed match with two or more requests of its own (points, then
-- shots in 1000-row pages), so one profile view sent a dozen requests to a
-- small database at once, each planned and RLS-checked again. This answers
-- the same rows with one request and one RLS check, one row per match, which
-- also stays under PostgREST's 1000-row cap.
--
-- SECURITY INVOKER on purpose: the rows are exactly those the caller's own
-- select policies on points and shots return, as the per-match reads are. A
-- match the caller cannot see, or that has no points, has no row.
--
-- The columns and the order are getMatchPointsFromSupabase's own
-- (src/lib/data/match-points-server.ts); change the two together.
--
-- Whole rows into json_agg, not json_build_object per row: on a six-match
-- season (4,400 shots) that is about 70 ms against 420 ms.
--
-- The app works without it: a missing function reads match by match.

create or replace function public.season_points(p_match_ids uuid[])
returns table (match_id uuid, points json, shots json)
language sql
stable
security invoker
set search_path = ''
as $$
  with pts as (
    select x.match_id, json_agg(x order by x.point_number) as rows
      from (
        select id, match_id, point_number, set_number, game_number, set_score,
               game_score, point_score, result_type, won_by_player1,
               server_is_player1, is_break_point, is_set_point,
               is_match_point, rally_length, duration, video_time, flags
          from public.points
         where match_id = any (p_match_ids)
      ) x
     group by x.match_id
  ),
  sht as (
    select x.match_id,
           json_agg(
             x order by x.point_id, x.shot_number, x.video_time nulls last, x.id
           ) as rows
      from (
        select id, match_id, point_id, shot_number, is_player1, shot_type,
               spin_type, video_time, bounce_video_time, zone, result,
               contact_x, contact_y, landing_x, landing_y
          from public.shots
         where match_id = any (p_match_ids)
      ) x
     group by x.match_id
  )
  select pts.match_id, pts.rows, coalesce(sht.rows, '[]'::json)
    from pts
    left join sht on sht.match_id = pts.match_id;
$$;

comment on function public.season_points(uuid[]) is
  'The points and shots of several matches, one row per match, under the caller''s own RLS. Read by the player profile''s season.';

revoke all on function public.season_points(uuid[]) from public, anon;
grant execute on function public.season_points(uuid[]) to authenticated, service_role;
