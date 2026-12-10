-- ask_private.point_courts(): a returned serve counts as in only when its
-- bounce lies inside a service box.
--
-- 20261209034702 widened "landed in" from the In label to "or the serve that
-- was played and a stroke follows it", on the reasoning that a fault is
-- followed by nothing but another serve. That is false: returners hit faults
-- back. Of the 284 points that rule decided from an unlabelled serve's bounce,
-- 188 had the bounce outside every service box (174 of them SwingVision), so
-- they were plain faults, and a fault's bounce can be on either side.
--
-- A serve now landed in when it is labelled In; or when it is the played
-- serve, a stroke follows it, AND its bounce is inside one of the four
-- service boxes (within the singles sidelines and between the net and the
-- service line, each with 0.2 m of slack). That keeps the case the widening
-- was for (a good serve stored Out because its contact was misread) and
-- drops the faults. What it cannot tell apart is a fault that lands inside
-- the other box and is hit back.
--
-- Everything else is unchanged. The function is restated whole and every
-- match is rebuilt. The TypeScript twin is `positionCourtOf`
-- (lib/data/service-court.ts); tests/database/point-courts.test.mjs runs this
-- file last.
--
-- Applied to the live database on 2026-12-09 as version 20261209211522
-- (`point_courts_returned_serve_in_box`) through the Supabase MCP. VERIFIED
-- there: 201 points stopped being read from an unlabelled serve's bounce and
-- 4 of them changed court; courts are read from the bounce on 8,778 points,
-- the contact on 1,614 and the score on 3,157; 238 points are flagged, as
-- before; the eight points the first fix was reported on still read Ad.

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
           s.landing_y > 11.885 as lands_high,
           lower(btrim(coalesce(s.result, ''))) = 'in' as labelled_in,
           -- Inside one of the four service boxes, with 0.2 m of slack: the
           -- singles sideline is 4.115 m out, the service line 6.4 m from
           -- the net.
           coalesce(
             abs(s.landing_x) <= 4.315 and abs(s.landing_y - 11.885) <= 6.6,
             false
           ) as in_service_box,
           -- The serve that was played: the second when there was one, the
           -- higher shot number when a first serve is stored twice.
           row_number() over (
             partition by s.point_id
             order by (s.shot_type = 'Second Serve') desc, s.shot_number desc, s.id desc
           ) = 1 as is_played,
           exists (
             select 1
               from public.shots r
              where r.point_id = s.point_id
                and r.shot_number > s.shot_number
                and coalesce(r.shot_type, '') not in ('First Serve', 'Second Serve', 'Feed')
           ) as stroke_follows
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
             -- Only a serve that landed in: labelled In, or played, followed
             -- by a stroke and bounced inside a service box. A returner often
             -- hits a fault back, and a fault can bounce anywhere.
             when not (
               v.labelled_in
               or (v.is_played and v.stroke_follows and v.in_service_box)
             ) then null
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
             when pp.lx_server < 0 then 'Deuce'
             when pp.lx_server > 0 then 'Ad'
             when pp.cx_server > 0 then 'Deuce'
             when pp.cx_server < 0 then 'Ad'
           end as position_court,
           case
             when pp.lx_server is not null then 'landing'
             when pp.cx_server is not null then 'contact'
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


do $$
declare
  written integer;
begin
  written := public.rebuild_ask_point_facts(array(select id from public.matches));
  raise notice 'ask_point_facts: % rows rebuilt', written;
end
$$;
