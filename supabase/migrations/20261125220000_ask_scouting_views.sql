-- Ask: scouting film in the views.
--
-- A scouting match has no "me": both seats are outside players, so
-- `ask.my_matches()` gives it a null side in a program scope. Until now that
-- left `ask.matches` showing the row with no names on it, and the four views
-- that need a side (`ask.match_stats`, `ask.points`, `ask.point_plays`,
-- `ask.shots`) dropping it, so there was nowhere to read a scouted player's
-- numbers at all.
--
--   ask.matches         gains `scouting`, and names both seats of a scouting
--                       row: seat one in `player_name`, seat two in
--                       `opponent_name`. `i_won` is null on every scouting
--                       row; `score_text` reads seat one first.
--   ask.scouting_stats  new: the statistics of scouting matches, one row per
--                       scouted player per match, keyed by the player's name
--                       instead of a me/opponent side.
--
-- Who sees any of this is not decided here. Both views take their matches
-- from `ask.my_matches()` and nowhere else, and that function already refuses
-- a program's scouting film to a member who is not owner, coach or staff
-- (20261125190000_scouting_access). A player in the program therefore gets no
-- scouting row from either view. The four side-turned views are untouched:
-- they keep dropping scouting rows, which is what keeps scouting numbers out
-- of every "my" statistic.
--
-- Nothing is dropped. `ask.matches` keeps the live body (read from the
-- catalog on 2026-11-26; identical to 20261104192304) with its one new column
-- appended last, so `create or replace` keeps its grants. Not security_invoker,
-- like every ask view: each runs as its owner and `ask_reader` holds no grant
-- on the tables underneath.

-- ── ask.matches ────────────────────────────────────────────────────────────

create or replace view ask.matches as
with mine as (
  select mm.match_id,
         mm.me_is_player1,
         case
           when mm.me_is_player1 then 'player1'
           when not mm.me_is_player1 then 'player2'
         end as side
    from ask.my_matches() mm
)
select m.id as match_id,
       (m.date at time zone 'utc')::date as played_on,
       -- A scouting row has no viewer seat, so it is named seat by seat:
       -- seat two here, seat one in player_name.
       case
         when m.scouting then m.player2_name
         when mine.side = 'player1' then m.player2_name
         when mine.side = 'player2' then m.player1_name
         else null
       end as opponent_name,
       m.opponent_hand,
       m.opponent_backhand,
       m.tournament_name as tournament,
       m.round,
       m.court_type,
       m.match_type,
       -- Nobody on a scouting row is the viewer, so nobody won it for them.
       -- Stated here rather than left to the null side: the personal arm of
       -- ask.my_matches() reads "both seats empty, created by me" as seat one.
       case
         when m.scouting then null
         else ask.i_won(m.score, mine.side)
       end as i_won,
       case
         when jsonb_typeof(m.score -> 'player1') = 'array'
          and jsonb_typeof(m.score -> 'player2') = 'array'
          and jsonb_array_length(m.score -> 'player1') > 0
          and jsonb_array_length(m.score -> 'player2') > 0 then (
           select string_agg(
                    case mine.side
                      when 'player2' then
                        coalesce((m.score -> 'player2' -> (s.i::integer - 1)) #>> '{}', '0')
                        || '-' || (s.v #>> '{}')
                      else
                        (s.v #>> '{}') || '-'
                        || coalesce((m.score -> 'player2' -> (s.i::integer - 1)) #>> '{}', '0')
                    end,
                    ', ' order by s.i)
             from jsonb_array_elements(m.score -> 'player1') with ordinality s(v, i)
         )
         else null
       end as score_text,
       case m.source_provider
         when 'splitstep' then 'video'
         when 'swing-vision' then 'swingvision'
         else m.source_provider
       end as source,
       case
         when m.duration is null then null
         else round(m.duration::numeric / 1000.0)::integer
       end as duration_seconds,
       exists (select 1 from public.match_stats s where s.match_id = m.id) as has_stats,
       -- ask.side_player_name(): in a program scope the roster player's name
       -- (one spelling per player), else the name stored on the match. The
       -- membership and program checks it repeats are already true of every
       -- my_matches() row in a program scope.
       case when m.scouting then m.player1_name else coalesce(
         (
           select nullif(btrim(coalesce(pp.first_name, '') || ' ' || coalesce(pp.last_name, '')), '')
             from public.program_players pp
            where m.program_id is not null
              and m.program_id = ask.scope_program_id()
              and pp.program_id = m.program_id
              and pp.merged_into_id is null
              and pp.archived_at is null
              and (pp.id = seat.id or pp.claimed_by_user_id = seat.id)
            order by (pp.id = seat.id) desc
            limit 1
         ),
         seat.stored_name
       ) end as player_name,
       -- A scalar subquery with limit 1, never exists(): the planner may run
       -- an exists() as a hashed subplan, one scan of every shot in the
       -- database (643 ms warm for an 18-match player on 2026-10-27); this
       -- form probes the match's own points and shots by index and stops at
       -- the first positioned shot (17 ms for the same matches).
       coalesce((
         select true
           from public.points p
           join public.shots s on s.point_id = p.id
          where p.match_id = m.id
            and ((s.contact_x is not null and s.contact_y is not null
                  and s.contact_x <> 0::double precision
                  and s.contact_y <> 11.885::double precision)
              or (s.landing_x is not null and s.landing_y is not null
                  and s.landing_x <> 0::double precision
                  and s.landing_y <> 11.885::double precision))
          limit 1
       ), false) as has_coords,
       -- The linked program's name, or the school as typed: the two columns
       -- are either/or (matches_opponent_program_or_school_check).
       coalesce(op.school_name, m.opponent_school) as opponent_school,
       m.opponent_program_id,
       op.conference as opponent_conference,
       coalesce(m.verified and m.verified_at is not null, false) as is_verified,
       coalesce(
         m.source_provider = 'swing-vision'
           or (m.verified and m.verified_at is not null and m.errors_judged_at is not null),
         false
       ) as errors_judged,
       m.scouting
  from public.matches m
  join mine on mine.match_id = m.id
  -- College rows only: this view runs as its owner, so programs RLS does not
  -- hide a custom organisation's name here.
  left join public.programs op on op.id = m.opponent_program_id and op.org_type = 'college'
  cross join lateral (
    select case mine.side
             when 'player1' then m.player1_id
             when 'player2' then m.player2_id
           end as id,
           case mine.side
             when 'player1' then m.player1_name
             when 'player2' then m.player2_name
           end as stored_name
  ) as seat;

comment on column ask.matches.scouting is
  'True when the match is scouting film: two outside players, neither of them the viewer or on the viewer''s team. Never counts toward a record, a win-loss count or a season statistic.';
comment on column ask.matches.opponent_name is
  'The other player''s name; null when the viewer''s side cannot be determined. On a scouting match, the second of the two scouted players.';
comment on column ask.matches.player_name is
  'The player this match is turned to ("me" in the other views): in a program scope the roster player''s name, one spelling per player; in a personal scope the viewer''s name as stored on the match. On a scouting match, the first of the two scouted players, who is nobody''s "me".';
comment on column ask.matches.i_won is
  'True if the viewer won, false if they lost, null when the score cannot say (no score, level sets, or unknown side). Always null on a scouting match.';
comment on column ask.matches.score_text is
  'Per-set games from the viewer''s seat, e.g. 6-4, 3-6, 7-5 (viewer first); tiebreak points omitted; null when there is no score. On a scouting match, the first scouted player''s games first.';

-- ── ask.scouting_stats ─────────────────────────────────────────────────────

-- The stat columns are ask.match_stats's, in its order. The rows come through
-- `ask.my_stat_rows()` (which filters on `ask.my_match_ids()`, the same rule)
-- and are then joined to `ask.my_matches()`, as ask.match_stats does.
create or replace view ask.scouting_stats as
with mine as (
  select mm.match_id
    from ask.my_matches() mm
)
select s.match_id,
       case when s.is_player1 then m.player1_name else m.player2_name end as player_name,
       -- The linked program's name, or the school as typed. Seat one keeps
       -- its school in player1_program_id / player1_school, seat two in the
       -- opponent columns every match has.
       case
         when s.is_player1 then coalesce(p1.school_name, m.player1_school)
         else coalesce(op.school_name, m.opponent_school)
       end as player_school,
       case when s.is_player1 then m.player2_name else m.player1_name end as opponent_name,
       case
         when s.is_player1 then coalesce(op.school_name, m.opponent_school)
         else coalesce(p1.school_name, m.player1_school)
       end as opponent_school,
       s.aces,
       s.double_faults,
       s.winners,
       s.unforced_errors,
       s.forced_errors,
       s.avg_rally_length,
       s.first_serves,
       s.first_serves_in,
       s.first_serve_points_won,
       s.second_serves,
       s.second_serves_in,
       s.second_serve_points_won,
       s.service_games,
       s.service_games_won,
       s.first_returns,
       s.first_returns_in,
       s.first_return_points_won,
       s.second_returns,
       s.second_returns_in,
       s.second_return_points_won,
       s.return_games,
       s.return_games_won,
       s.break_points_faced,
       s.break_points_saved,
       s.break_point_opportunities,
       s.break_points_converted,
       s.set_points_faced,
       s.set_points_saved,
       s.set_point_opportunities,
       s.set_points_converted,
       s.total_points,
       s.total_points_won,
       s.service_winners,
       s.forehand_winners,
       s.backhand_winners,
       s.forehand_unforced_errors,
       s.backhand_unforced_errors,
       s.volley_winners,
       s.net_points_appearances,
       s.net_points_won,
       s.serve_wide,
       s.serve_body,
       s.serve_t,
       s.return_cross_court,
       s.return_down_the_line,
       s.return_middle,
       s.return_contact_inside,
       s.return_contact_middle,
       s.return_contact_deep,
       s.short_rally_won,
       s.short_rally_total,
       s.medium_rally_won,
       s.medium_rally_total,
       s.long_rally_won,
       s.long_rally_total,
       s.first_serve_pct,
       s.first_serve_won_pct,
       s.second_serve_won_pct,
       s.service_games_won_pct,
       s.first_return_in_pct,
       s.second_return_in_pct,
       s.first_return_won_pct,
       s.second_return_won_pct,
       s.return_games_won_pct,
       s.break_points_saved_pct,
       s.break_points_converted_pct,
       s.set_points_saved_pct,
       s.set_points_converted_pct,
       s.total_points_won_pct,
       s.serve_rating,
       s.return_rating,
       s.under_pressure_rating,
       s.short_rally_won_pct,
       s.medium_rally_won_pct,
       s.long_rally_won_pct,
       s.serve_wide_pct,
       s.serve_body_pct,
       s.serve_t_pct,
       s.return_cross_court_pct,
       s.return_down_the_line_pct,
       s.return_middle_pct,
       s.return_contact_inside_pct,
       s.return_contact_middle_pct,
       s.return_contact_deep_pct
  from ask.my_stat_rows() s
  join mine on mine.match_id = s.match_id
  join public.matches m on m.id = s.match_id and m.scouting
  -- College rows only, as in ask.matches: this view runs as its owner, so
  -- programs RLS does not hide a custom organisation's name here.
  left join public.programs p1 on p1.id = m.player1_program_id and p1.org_type = 'college'
  left join public.programs op on op.id = m.opponent_program_id and op.org_type = 'college';

comment on view ask.scouting_stats is
  'Statistics of scouting matches (ask.matches.scouting), one row per scouted player per match: two rows for a match with statistics. Neither player is the viewer, so there is no me/opponent side; each row is keyed by player_name. Counters are whole-match totals; _pct columns are percentages 0–100, null when the denominator is zero. Never part of a record or of the viewer''s own statistics.';
comment on column ask.scouting_stats.match_id is
  'The scouting match these statistics belong to; join to ask.matches.match_id.';
comment on column ask.scouting_stats.player_name is
  'The scouted player this row''s statistics belong to, as named on the match. Group by it to follow one player across matches.';
comment on column ask.scouting_stats.player_school is
  'The school player_name plays for: the linked program''s name, or the school as typed; null when not recorded.';
comment on column ask.scouting_stats.opponent_name is
  'The player on the other side of the net in this match: the other scouted player.';
comment on column ask.scouting_stats.opponent_school is
  'The school opponent_name plays for: the linked program''s name, or the school as typed; null when not recorded.';

-- Every stat column means what it means in ask.match_stats, and carries that
-- column's comment word for word. "This side" is the row's player, "the other
-- side" the opponent_name. Written out rather than copied from the catalog in
-- a loop: `tests/ask-prompt.spec.ts` reads these lines and holds them to
-- `src/lib/services/ask/schema.ts`, which takes each meaning from its
-- ask.match_stats entry. So a later migration that re-words a match_stats
-- comment fails that spec until the same column is re-worded here, where a
-- copy made once at migration time would have gone stale unnoticed.
comment on column ask.scouting_stats.aces is
  'Serves this side hit that the other side could not touch (aces).';
comment on column ask.scouting_stats.double_faults is
  'Points this side lost by missing both serves (double faults).';
comment on column ask.scouting_stats.winners is
  'Shots this side hit in the rally that won the point outright (winners). Serves are not included: aces and service_winners are counted on their own.';
comment on column ask.scouting_stats.unforced_errors is
  'Points this side lost by missing a shot. This is every error the side made unless forced_errors is non-null; then it is only the unforced ones (unforced errors). For every error whether or not the split was judged, compute unforced_errors + coalesce(forced_errors, 0) as errors.';
comment on column ask.scouting_stats.forced_errors is
  'Points this side lost by missing a shot under pressure from the other side (forced errors); null when nobody judged the split — an unverified video match, or one verified before the split existed; SwingVision matches and matches verified from now on carry it.';
comment on column ask.scouting_stats.avg_rally_length is
  'Average number of shots per point across the match, the same for both sides.';
comment on column ask.scouting_stats.first_serves is
  'Points on which this side hit a first serve (first-serve attempts).';
comment on column ask.scouting_stats.first_serves_in is
  'First serves by this side that landed in.';
comment on column ask.scouting_stats.first_serve_points_won is
  'Points this side won after its first serve landed in.';
comment on column ask.scouting_stats.second_serves is
  'Points on which this side needed a second serve (second-serve attempts).';
comment on column ask.scouting_stats.second_serves_in is
  'Second serves by this side that landed in.';
comment on column ask.scouting_stats.second_serve_points_won is
  'Points this side won after its second serve landed in.';
comment on column ask.scouting_stats.service_games is
  'Games this side served.';
comment on column ask.scouting_stats.service_games_won is
  'Games this side served and won (holds of serve).';
comment on column ask.scouting_stats.first_returns is
  'Points on which this side returned the other side''s first serve.';
comment on column ask.scouting_stats.first_returns_in is
  'Returns of a first serve by this side that landed in.';
comment on column ask.scouting_stats.first_return_points_won is
  'Points this side won when returning a first serve.';
comment on column ask.scouting_stats.second_returns is
  'Points on which this side returned the other side''s second serve.';
comment on column ask.scouting_stats.second_returns_in is
  'Returns of a second serve by this side that landed in.';
comment on column ask.scouting_stats.second_return_points_won is
  'Points this side won when returning a second serve.';
comment on column ask.scouting_stats.return_games is
  'Games this side returned (the other side served).';
comment on column ask.scouting_stats.return_games_won is
  'Return games this side won (breaks of serve).';
comment on column ask.scouting_stats.break_points_faced is
  'Break points this side faced on its own serve.';
comment on column ask.scouting_stats.break_points_saved is
  'Break points this side faced and won (saved).';
comment on column ask.scouting_stats.break_point_opportunities is
  'Break points this side held while returning (chances to break).';
comment on column ask.scouting_stats.break_points_converted is
  'Break-point chances this side won (converted).';
comment on column ask.scouting_stats.set_points_faced is
  'Set points the other side held against this side.';
comment on column ask.scouting_stats.set_points_saved is
  'Set points against this side that it won (saved).';
comment on column ask.scouting_stats.set_point_opportunities is
  'Set points this side held (chances to close a set).';
comment on column ask.scouting_stats.set_points_converted is
  'Set-point chances this side won (converted).';
comment on column ask.scouting_stats.total_points is
  'Points played in the match, the same for both sides.';
comment on column ask.scouting_stats.total_points_won is
  'Points this side won.';
comment on column ask.scouting_stats.service_winners is
  'Serves by this side that won the point without being an ace (the return was touched but not made).';
comment on column ask.scouting_stats.forehand_winners is
  'Winners this side hit on the forehand.';
comment on column ask.scouting_stats.backhand_winners is
  'Winners this side hit on the backhand.';
comment on column ask.scouting_stats.forehand_unforced_errors is
  'Unforced errors this side made on the forehand.';
comment on column ask.scouting_stats.backhand_unforced_errors is
  'Unforced errors this side made on the backhand.';
comment on column ask.scouting_stats.volley_winners is
  'Winners this side hit at the net (volleys and overheads).';
comment on column ask.scouting_stats.net_points_appearances is
  'Points on which this side came to the net: a volley, an overhead up the court, or any rally shot from inside the service line.';
comment on column ask.scouting_stats.net_points_won is
  'Points this side won after coming to the net.';
comment on column ask.scouting_stats.serve_wide is
  'Serves by this side placed wide (toward the sideline).';
comment on column ask.scouting_stats.serve_body is
  'Serves by this side placed at the returner''s body.';
comment on column ask.scouting_stats.serve_t is
  'Serves by this side placed down the T (the centre line).';
comment on column ask.scouting_stats.return_cross_court is
  'Returns by this side hit cross-court.';
comment on column ask.scouting_stats.return_down_the_line is
  'Returns by this side hit down the line.';
comment on column ask.scouting_stats.return_middle is
  'Returns by this side hit through the middle of the court.';
comment on column ask.scouting_stats.return_contact_inside is
  'Returns this side struck from inside the baseline (early, aggressive position).';
comment on column ask.scouting_stats.return_contact_middle is
  'Returns this side struck from around the baseline.';
comment on column ask.scouting_stats.return_contact_deep is
  'Returns this side struck from well behind the baseline.';
comment on column ask.scouting_stats.short_rally_won is
  'Points this side won in rallies of 1–4 shots.';
comment on column ask.scouting_stats.short_rally_total is
  'Points played in rallies of 1–4 shots, the same for both sides.';
comment on column ask.scouting_stats.medium_rally_won is
  'Points this side won in rallies of 5–9 shots.';
comment on column ask.scouting_stats.medium_rally_total is
  'Points played in rallies of 5–9 shots, the same for both sides.';
comment on column ask.scouting_stats.long_rally_won is
  'Points this side won in rallies of 10 or more shots.';
comment on column ask.scouting_stats.long_rally_total is
  'Points played in rallies of 10 or more shots, the same for both sides.';
comment on column ask.scouting_stats.first_serve_pct is
  'Share of this side''s first serves that landed in, 0–100; null when it hit none.';
comment on column ask.scouting_stats.first_serve_won_pct is
  'Share of points this side won when its first serve landed in, 0–100.';
comment on column ask.scouting_stats.second_serve_won_pct is
  'Share of points this side won when its second serve landed in, 0–100.';
comment on column ask.scouting_stats.service_games_won_pct is
  'Share of this side''s service games it held, 0–100.';
comment on column ask.scouting_stats.first_return_in_pct is
  'Share of first serves this side returned into play, 0–100.';
comment on column ask.scouting_stats.second_return_in_pct is
  'Share of second serves this side returned into play, 0–100.';
comment on column ask.scouting_stats.first_return_won_pct is
  'Share of points this side won when returning a first serve, 0–100.';
comment on column ask.scouting_stats.second_return_won_pct is
  'Share of points this side won when returning a second serve, 0–100.';
comment on column ask.scouting_stats.return_games_won_pct is
  'Share of the other side''s service games this side broke, 0–100.';
comment on column ask.scouting_stats.break_points_saved_pct is
  'Share of break points this side faced that it saved, 0–100; null when it faced none.';
comment on column ask.scouting_stats.break_points_converted_pct is
  'Share of this side''s break-point chances it converted, 0–100; null when it had none.';
comment on column ask.scouting_stats.set_points_saved_pct is
  'Share of set points against this side that it saved, 0–100; null when it faced none.';
comment on column ask.scouting_stats.set_points_converted_pct is
  'Share of this side''s set-point chances it converted, 0–100; null when it had none.';
comment on column ask.scouting_stats.total_points_won_pct is
  'Share of all points in the match this side won, 0–100.';
comment on column ask.scouting_stats.serve_rating is
  'Composite serve score: first-serve %, first- and second-serve points won %, and service games held % summed, plus aces minus double faults; higher is better, null when any part is missing.';
comment on column ask.scouting_stats.return_rating is
  'Composite return score: first- and second-serve return points won %, return games won % and break points converted % summed; higher is better, null when any part is missing.';
comment on column ask.scouting_stats.under_pressure_rating is
  'Average of the break- and set-point percentages this side had a chance at (saved and converted), 0–100; null when it had none.';
comment on column ask.scouting_stats.short_rally_won_pct is
  'Share of 1–4 shot rallies this side won, 0–100; null when there were none.';
comment on column ask.scouting_stats.medium_rally_won_pct is
  'Share of 5–9 shot rallies this side won, 0–100; null when there were none.';
comment on column ask.scouting_stats.long_rally_won_pct is
  'Share of rallies of 10 or more shots this side won, 0–100; null when there were none.';
comment on column ask.scouting_stats.serve_wide_pct is
  'Share of this side''s placed serves that went wide, 0–100.';
comment on column ask.scouting_stats.serve_body_pct is
  'Share of this side''s placed serves that went at the body, 0–100.';
comment on column ask.scouting_stats.serve_t_pct is
  'Share of this side''s placed serves that went down the T, 0–100.';
comment on column ask.scouting_stats.return_cross_court_pct is
  'Share of this side''s returns hit cross-court, 0–100.';
comment on column ask.scouting_stats.return_down_the_line_pct is
  'Share of this side''s returns hit down the line, 0–100.';
comment on column ask.scouting_stats.return_middle_pct is
  'Share of this side''s returns hit through the middle, 0–100.';
comment on column ask.scouting_stats.return_contact_inside_pct is
  'Share of this side''s returns struck from inside the baseline, 0–100.';
comment on column ask.scouting_stats.return_contact_middle_pct is
  'Share of this side''s returns struck from around the baseline, 0–100.';
comment on column ask.scouting_stats.return_contact_deep_pct is
  'Share of this side''s returns struck from well behind the baseline, 0–100.';

-- ── Grants ─────────────────────────────────────────────────────────────────

-- The reader and nobody else, the grant every ask view holds (relacl on
-- 2026-11-26: the owner and ask_reader=r, on all five). The revoke is the
-- default a new view in this schema already has; it is restated so the file
-- reads whole. ask.matches keeps its grant through `create or replace`.
revoke all on ask.scouting_stats from public, anon, authenticated;
grant select on ask.scouting_stats to ask_reader;
