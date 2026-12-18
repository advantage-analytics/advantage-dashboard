-- ask_private.point_courts(): the service court of every point, read from
-- where the server stood before it is read from the score.
--
-- The court (ask.points.court, ask.point_plays.court, the Video filter's
-- Side) was the parity of the point score: 0-0, 15-15 and 40-40 Deuce,
-- 15-0 and 30-15 Ad. That is wrong under no-ad scoring, which college tennis
-- plays: at 40-40 the RETURNER picks the side, so the deciding point is
-- served from either court, and every one played to the ad side read Deuce.
-- It is also wrong wherever the record is missing or repeats a point, since
-- every later point of that game then reads the other court.
--
-- The rule, in order (its TypeScript twin is `courtFactsOf`,
-- match-filters/score.ts, over `positionCourtOf`, lib/data/service-court.ts;
-- tests/service-court.spec.ts and tests/database/point-courts.test.mjs hold
-- the two to the same cases):
--
--   1. contact   where the server struck the serve, across the court, in the
--                SERVER's frame (positive to their right as they face the
--                net): right of the centre mark by more than 0.2 m is Deuce,
--                left by more than 0.2 m is Ad.
--   2. landing   where the serve bounced, when no contact is measured or it
--                sits within 0.2 m of the centre mark: a Deuce serve lands
--                in the box on the server's left, an Ad serve on their
--                right. The same 0.2 m band applies: a T serve on the centre
--                line says nothing.
--   3. score     the old rule, only when neither position decides.
--
-- The stored frame is fixed for the match (y 0 to 23.77 baseline to
-- baseline, x about the centre line, 20261027032924) and does not follow end
-- changes, so the server's frame is read off the serve itself: struck below
-- the net line (y < 11.885) the server is at the low end and x is already
-- theirs; struck above it, x is mirrored. With no contact, the bounce says
-- which end: a serve lands on the far half. No viewer is involved, so the
-- answer is the same whoever reads it and whoever served.
--
-- Which serve: the one that was played (the second when there was one, else
-- the first; the higher shot number when a first serve is stored twice),
-- then the fault before it. The server stands on the same side for both, so
-- the fault's contact stands in when the played serve's is missing or in the
-- band, and likewise its bounce.
--
-- What is not a position, as in ask.shots: a contact at exactly x = 0 or
-- y = 11.885 and a bounce at exactly x = 0 or y = 11.885 (unmeasured), a
-- bounce on a ball that hit the net, and a bounce on the server's own half.
-- A bounce within 5 cm of a service line is skipped too (ask.shots'
-- landing_pinned, here for every source rather than SwingVision alone: the
-- Video filter does not know a point's source, and the two must agree).
--
-- One guard for a whole match. Where a match's positions contradict its own
-- score on most of the points that can be compared (ten or more with a
-- readable score that is not 40-40, half of them or fewer agreeing), its
-- positions say nothing about the court (seven seeded SwingVision matches:
-- four store x mirrored, three agree on exactly half) and the match keeps the
-- score rule, court_source 'score', throughout. The worst real match agrees
-- on 64%.
--
-- court_mismatch: the position decided the court, the score is readable and
-- is NOT 40-40 (nor AD-AD), and the score says the other court. No returner
-- chose that, so the record is missing a point, repeats one, or has the
-- score wrong. Never set on a match the guard above distrusts.
--
-- Not executable by anyone but its owner: rebuild_ask_point_facts() (a
-- SECURITY DEFINER function of the same owner) is its only caller.
--
-- Applied to the live database on 2026-12-07 as version 20261208034833
-- (`point_service_courts`) through the Supabase MCP.

create schema if not exists ask_private;

create or replace function ask_private.point_courts(match_ids uuid[])
returns table (
  point_id uuid,
  court text,
  court_source text,
  court_mismatch boolean
)
language sql
stable
set search_path = ''
as $function$
  with pts as (
    -- The score rule's inputs, exactly as ask.points has always read them.
    select p.id as point_id,
           p.match_id,
           bool_or(coalesce(p.point_score, '0-0') <> '0-0')
             over (partition by p.match_id) as has_point_score,
           row_number() over (
             partition by p.match_id, p.set_number, p.game_number
             order by p.point_number
           ) - 1 as index_in_game,
           case upper(btrim(split_part(coalesce(p.point_score, ''), '-', 1)))
             when '0' then 0 when '15' then 1 when '30' then 2 when '40' then 3 when 'AD' then 4
           end as rung_a,
           case upper(btrim(split_part(coalesce(p.point_score, ''), '-', 2)))
             when '0' then 0 when '15' then 1 when '30' then 2 when '40' then 3 when 'AD' then 4
           end as rung_b
      from public.points p
     where p.match_id = any(match_ids)
       and not (p.flags ? 'let_replayed')
  ),
  serves as (
    select s.point_id,
           s.id,
           s.shot_number,
           s.shot_type,
           case
             when s.contact_x is null or s.contact_y is null
               or s.contact_x = 0 or s.contact_y = 11.885 then null
             else s.contact_x
           end as cx,
           case
             when s.contact_x is null or s.contact_y is null
               or s.contact_x = 0 or s.contact_y = 11.885 then null
             else s.contact_y < 11.885
           end as low_by_contact,
           case
             when s.landing_x is null or s.landing_y is null
               or s.landing_x = 0 or s.landing_y = 11.885
               or lower(btrim(coalesce(s.result, ''))) = 'net'
               or least(abs(s.landing_y - 5.485), abs(s.landing_y - 18.285)) < 0.05
               then null
             else s.landing_x
           end as lx,
           s.landing_y > 11.885 as lands_high
      from public.shots s
      join pts on pts.point_id = s.point_id
     where s.shot_type in ('First Serve', 'Second Serve')
       and s.result is distinct from 'Let'
  ),
  framed as (
    -- Each serve's two readings in the SERVER's frame.
    select v.point_id,
           v.id,
           v.shot_number,
           v.shot_type,
           case when v.low_by_contact then v.cx else -v.cx end as cx_server,
           case
             when v.lx is null then null
             -- A bounce on the server's own half is not a serve's bounce.
             when v.low_by_contact is not null and v.low_by_contact <> v.lands_high then null
             when coalesce(v.low_by_contact, v.lands_high) then v.lx
             else -v.lx
           end as lx_server
      from serves v
  ),
  per_point as (
    select f.point_id,
           (array_agg(f.cx_server order by (f.shot_type = 'Second Serve') desc, f.shot_number desc, f.id desc)
              filter (where abs(f.cx_server) > 0.2))[1] as cx_server,
           (array_agg(f.lx_server order by (f.shot_type = 'Second Serve') desc, f.shot_number desc, f.id desc)
              filter (where abs(f.lx_server) > 0.2))[1] as lx_server
      from framed f
     group by f.point_id
  ),
  read as (
    select p.point_id,
           p.match_id,
           case
             when pp.cx_server > 0 then 'Deuce'
             when pp.cx_server < 0 then 'Ad'
             when pp.lx_server < 0 then 'Deuce'
             when pp.lx_server > 0 then 'Ad'
           end as position_court,
           case
             when pp.cx_server is not null then 'contact'
             when pp.lx_server is not null then 'landing'
           end as position_source,
           case
             when p.has_point_score and p.rung_a is not null and p.rung_b is not null
               then case when (p.rung_a + p.rung_b) % 2 = 0 then 'Deuce' else 'Ad' end
           end as rung_court,
           case when p.index_in_game % 2 = 0 then 'Deuce' else 'Ad' end as index_court,
           -- 40-40 and the parser's rarer AD-AD: the returner may choose.
           coalesce((p.rung_a = 3 and p.rung_b = 3) or (p.rung_a = 4 and p.rung_b = 4), false) as is_level
      from pts p
      left join per_point pp on pp.point_id = p.point_id
  ),
  judged as (
    select r.*,
           count(*) filter (
             where r.position_court is not null and r.rung_court is not null and not r.is_level
           ) over (partition by r.match_id) as comparable,
           count(*) filter (
             where r.position_court is not null and r.rung_court is not null and not r.is_level
               and r.position_court = r.rung_court
           ) over (partition by r.match_id) as agreeing
      from read r
  ),
  trusted as (
    select j.*,
           not (j.comparable >= 10 and j.agreeing * 2 <= j.comparable) as positions_trusted
      from judged j
  )
  select t.point_id,
         case
           when t.positions_trusted and t.position_court is not null then t.position_court
           else coalesce(t.rung_court, t.index_court)
         end as court,
         case
           when t.positions_trusted and t.position_court is not null then t.position_source
           else 'score'
         end as court_source,
         t.positions_trusted
           and t.position_court is not null
           and t.rung_court is not null
           and not t.is_level
           and t.position_court <> t.rung_court as court_mismatch
    from trusted t;
$function$;

comment on function ask_private.point_courts(uuid[]) is
  'The service court of every counted point of the given matches (Deuce or Ad), what decided it (contact, landing or score) and whether the position contradicts a readable score that is not 40-40. Whole matches only: the score fallback and the mirrored-frame guard both read the match. Called by rebuild_ask_point_facts().';

revoke all on function ask_private.point_courts(uuid[]) from public, anon, authenticated;
