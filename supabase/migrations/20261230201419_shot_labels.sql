-- Shot labels: what kind of ball each shot was, and how each side's net points
-- went, worked out once in the database instead of in every reader.
--
-- Until now the match report derived these in the browser
-- (match-filters/net-game.ts), so Ask, playlists and the connector could not
-- see them, and "Passed the net player" waited on a second download.
--
-- Four tables, none readable by a client role. Readers get them later through
-- views and functions that check who can see the match.
--
--   shot_heights          the ball's measured height, as the vendor saw it
--   match_height_quality  whether one match's heights can be believed
--   shot_labels           one row per shot: height type, drop shot, approach…
--   point_net_play        one row per side that came to the net in a point
--
-- Heights are apart from the labels, keyed by match and contact time and never
-- by shot id, because the ball-paths file lands after the shots do and a
-- corrected match can rewrite its shot rows.
--
-- NULL is always "unknown", never "no".
--
-- Nothing reads these tables yet, so applying this changes no screen.

set local lock_timeout = '5s';

-- ── 1. Measurements ─────────────────────────────────────────────────────────

create table public.shot_heights (
  match_id        uuid not null references public.matches(id) on delete cascade,
  contact_time    double precision not null,
  peak_height_m   double precision not null,
  net_height_m    double precision,
  landed_over     boolean not null default false,
  primary key (match_id, contact_time)
);

comment on table public.shot_heights is
  'Measured ball height per stroke, from the ball-paths file. Written only by replace_shot_heights(). contact_time is on the clock of shots.video_time.';
comment on column public.shot_heights.peak_height_m is
  'Highest sample before the bounce, metres.';
comment on column public.shot_heights.net_height_m is
  'Height where the flight crosses the net, metres; null when it never does. Stored for later: about 3% of balls in a typical match read too low here.';
comment on column public.shot_heights.landed_over is
  'The ball bounced well past the net on the far side, so a net height below the net is a measuring error.';

create table public.match_height_quality (
  match_id       uuid primary key references public.matches(id) on delete cascade,
  -- The vendor's November 2026 ball model. Before it no ball in 19 matches
  -- reached 5 m, so a match without it cannot say "no lobs".
  new_ball_model boolean not null,
  net_checked    integer not null check (net_checked >= 0),
  net_too_low    integer not null check (net_too_low between 0 and net_checked),
  trusted        boolean not null generated always as (
    new_ball_model and net_checked >= 20 and net_too_low * 10 <= net_checked
  ) stored,
  measured_at    timestamptz not null default now()
);

comment on table public.match_height_quality is
  'Whether a match''s ball heights can be believed: the newer ball model, and at most 10% of balls that landed over the net measured too low to clear it.';

-- ── 2. Labels ───────────────────────────────────────────────────────────────

create table public.shot_labels (
  shot_id         uuid primary key references public.shots(id) on delete cascade,
  match_id        uuid not null,
  peak_height_m   double precision,
  net_height_m    double precision,
  height_type     text check (height_type in ('normal', 'high', 'lob')),
  is_approach     boolean,
  is_drop_shot    boolean,
  is_passing_shot boolean
);
create index shot_labels_match_id_idx on public.shot_labels (match_id);

comment on table public.shot_labels is
  'One row per shot, kept current by triggers on points and shots through rebuild_shot_labels(). NULL is unknown, never no.';
comment on column public.shot_labels.height_type is
  'normal under 4 m, high from 4 m, lob from 4.5 m (38 balls checked on video, 2026-12-30). "High balls" are high and lob together. Null for a serve, volley or overhead, and where heights are missing or not trusted.';
comment on column public.shot_labels.is_drop_shot is
  'DRAFT rule, not checked on video: keep it out of every reader. Null for a backspin ball that hit the net, which may be a plain slice.';
comment on column public.shot_labels.is_passing_shot is
  'DRAFT rule, not checked on video: keep it out of every reader. Only sees an opponent who has already struck a ball at the net.';

create table public.point_net_play (
  point_id             uuid not null references public.points(id) on delete cascade,
  is_player1           boolean not null,
  match_id             uuid not null,
  entry                text not null check (entry in ('serve_volley', 'approach', 'drawn_in')),
  ending               text not null check (ending in (
    'winner', 'opponent_error', 'own_error', 'passed', 'lobbed', 'passed_or_lobbed'
  )),
  approach_shot_number integer not null,
  primary key (point_id, is_player1)
);
create index point_net_play_match_id_idx on public.point_net_play (match_id);

comment on table public.point_net_play is
  'One row per side that came to the net in a point: how it came in and how the point ended for it. The SQL twin of netEntryOf / netEndingOf (match-filters/net-game.ts).';
comment on column public.point_net_play.ending is
  'passed_or_lobbed: beaten by a groundstroke whose height is unknown.';

alter table public.shot_heights         enable row level security;
alter table public.match_height_quality enable row level security;
alter table public.shot_labels          enable row level security;
alter table public.point_net_play       enable row level security;
revoke all on public.shot_heights, public.match_height_quality,
  public.shot_labels, public.point_net_play
  from public, anon, authenticated, service_role;

-- ── 3. The rules ────────────────────────────────────────────────────────────

create or replace function public.rebuild_shot_labels(p_match_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  written integer;
begin
  if p_match_ids is null or cardinality(p_match_ids) = 0 then
    return 0;
  end if;

  with pts as (
    select p.id, p.match_id, p.server_is_player1, p.won_by_player1,
           lower(coalesce(p.result_type, '')) as ending_label
      from public.points p
     where p.match_id = any (p_match_ids)
       and not (p.flags ? 'let_replayed')
  ),
  -- Every shot in the order the app reads them, with the last shot each side
  -- struck before it.
  ordered as (
    select s.id, s.point_id, pts.match_id, s.shot_number, s.is_player1,
           s.contact_y, s.landing_y, s.video_time,
           lower(coalesce(s.shot_type, '')) as stroke,
           lower(coalesce(s.spin_type, '')) as spin,
           lower(btrim(coalesce(s.result, ''))) as result,
           coalesce(s.shot_type in ('First Serve', 'Second Serve'), false) as is_serve,
           coalesce(s.shot_type in ('First Serve', 'Second Serve', 'Feed'), false) as is_start,
           public.net_attempt_shot(s.shot_type, s.shot_number, s.contact_y) as at_net,
           row_number() over w as pos
      from public.shots s
      join pts on pts.id = s.point_id
    window w as (
      partition by s.point_id
      order by s.shot_number, s.video_time nulls last, s.id
    )
  ),
  linked as (
    select o.*,
           not o.is_start and o.stroke !~ 'volley|overhead|smash' as is_ground,
           max(o.pos) filter (where o.is_player1) over before as p1_pos,
           max(o.pos) filter (where not o.is_player1) over before as p2_pos
      from ordered o
    window before as (
      partition by o.point_id order by o.pos
      rows between unbounded preceding and 1 preceding
    )
  ),
  measured as (
    select l.*, h.peak_height_m, h.net_height_m,
           case
             when not l.is_ground or h.peak_height_m is null then null
             when h.peak_height_m >= 4.5 then 'lob'
             when h.peak_height_m >= 4.0 then 'high'
             else 'normal'
           end as height_type
      from linked l
      -- shots.video_time is a real, so it never equals the measured time
      -- exactly. Strokes are hundreds of milliseconds apart.
      left join lateral (
        select sh.peak_height_m, sh.net_height_m
          from public.shot_heights sh
          join public.match_height_quality q
            on q.match_id = sh.match_id and q.trusted
         where sh.match_id = l.match_id
           and sh.contact_time between l.video_time - 0.05 and l.video_time + 0.05
         order by abs(sh.contact_time - l.video_time)
         limit 1
      ) h on true
  ),
  -- The shot that decided the point: its last, but the server's last serve on
  -- a double fault (lastShotOf, model.ts).
  deciding as (
    select distinct on (m.point_id)
           m.point_id, m.is_player1, m.is_ground, m.height_type
      from measured m
      join pts on pts.id = m.point_id
     order by m.point_id,
              (m.is_serve and pts.ending_label like '%double fault%') desc,
              m.pos desc
  ),
  first_net as (
    select distinct on (m.point_id, m.is_player1)
           m.*,
           case when m.is_player1 then m.p1_pos else m.p2_pos end as own_pos,
           case when m.is_player1 then m.p2_pos else m.p1_pos end as opp_pos
      from measured m
     where m.at_net
     order by m.point_id, m.is_player1, m.pos
  ),
  entries as (
    select n.point_id, n.match_id, n.is_player1, n.pos, n.shot_number,
           n.own_pos, own.shot_number as own_number,
           pts.won_by_player1 = n.is_player1 as won,
           case
             when pts.ending_label = 'service winner' or pts.ending_label ~ '\mace\M'
               then pts.server_is_player1
             when pts.ending_label like '%winner%' then d.is_player1
           end as winner_by,
           d.is_player1 as last_by, d.is_ground as last_ground,
           d.height_type as last_height,
           case
             when pts.server_is_player1 = n.is_player1
              and n.stroke like '%volley%'
              and not exists (
                select 1 from measured b
                 where b.point_id = n.point_id and b.is_player1 = n.is_player1
                   and b.pos < n.pos and not b.is_start
              ) then 'serve_volley'
             when n.stroke like '%volley%' or n.stroke = 'overhead' then 'approach'
             -- Drawn in: ran onto a ball that died short on its own half.
             when (opp.landing_y - 11.885) * (n.contact_y - 11.885) > 0
              and abs(opp.landing_y - 11.885) <= 3.2
              and abs(n.contact_y - opp.landing_y) <= 3 then 'drawn_in'
             else 'approach'
           end as entry
      from first_net n
      join pts on pts.id = n.point_id
      join deciding d on d.point_id = n.point_id
      left join measured own on own.point_id = n.point_id and own.pos = n.own_pos
      left join measured opp on opp.point_id = n.point_id and opp.pos = n.opp_pos
  ),
  net_play as (
    select e.point_id, e.is_player1, e.match_id, e.entry,
           case
             when e.won then
               case when e.winner_by = e.is_player1 then 'winner' else 'opponent_error' end
             when e.last_by = e.is_player1 then 'own_error'
             when not e.last_ground then 'passed'
             when e.last_height in ('high', 'lob') then 'lobbed'
             when e.last_height = 'normal' then 'passed'
             else 'passed_or_lobbed'
           end as ending,
           case when e.entry = 'drawn_in' then e.pos
                else coalesce(e.own_pos, e.pos) end as approach_pos,
           case when e.entry = 'drawn_in' then e.shot_number
                else coalesce(e.own_number, e.shot_number) end as approach_shot_number
      from entries e
  ),
  -- A side that was never seen at the net, but struck a rally ball with no
  -- position recorded, may have been there.
  unsure as (
    select m.point_id, m.is_player1
      from measured m
     where m.is_ground and m.shot_number >= 3 and m.contact_y is null
     group by m.point_id, m.is_player1
  ),
  labels as (
    select m.id as shot_id, m.match_id,
           case when m.is_ground then m.peak_height_m end as peak_height_m,
           m.net_height_m, m.height_type,
           case
             when m.is_start then false
             when np.point_id is not null
               then np.entry = 'approach' and np.approach_pos = m.pos
             when u.point_id is not null then null
             else false
           end as is_approach,
           case
             when m.stroke not in ('forehand', 'backhand') then false
             when m.spin = '' then null
             when m.spin not in ('backspin', 'slice') then false
             when m.contact_y is null then null
             when abs(m.contact_y - 11.885) < 8 then false
             when m.result = 'net' or m.landing_y is null then null
             else abs(m.landing_y - 11.885) <= 3.2
           end as is_drop_shot,
           case
             when not m.is_ground or not coalesce(opp.at_net, false) then false
             when m.height_type is null then null
             else m.height_type = 'normal'
           end as is_passing_shot
      from measured m
      left join net_play np
        on np.point_id = m.point_id and np.is_player1 = m.is_player1
      left join unsure u
        on u.point_id = m.point_id and u.is_player1 = m.is_player1
      left join measured opp
        on opp.point_id = m.point_id
       and opp.pos = case when m.is_player1 then m.p2_pos else m.p1_pos end
  ),
  put_labels as (
    insert into public.shot_labels as t (
      shot_id, match_id, peak_height_m, net_height_m, height_type,
      is_approach, is_drop_shot, is_passing_shot
    )
    select l.shot_id, l.match_id, l.peak_height_m, l.net_height_m, l.height_type,
           l.is_approach, l.is_drop_shot, l.is_passing_shot
      from labels l
     order by l.shot_id
    on conflict (shot_id) do update set
      match_id        = excluded.match_id,
      peak_height_m   = excluded.peak_height_m,
      net_height_m    = excluded.net_height_m,
      height_type     = excluded.height_type,
      is_approach     = excluded.is_approach,
      is_drop_shot    = excluded.is_drop_shot,
      is_passing_shot = excluded.is_passing_shot
    -- A save rebuilds the whole match; only rows that changed are written.
    where (t.match_id, t.peak_height_m, t.net_height_m, t.height_type,
           t.is_approach, t.is_drop_shot, t.is_passing_shot)
      is distinct from
          (excluded.match_id, excluded.peak_height_m, excluded.net_height_m,
           excluded.height_type, excluded.is_approach, excluded.is_drop_shot,
           excluded.is_passing_shot)
    returning 1
  ),
  put_play as (
    insert into public.point_net_play as t (
      point_id, is_player1, match_id, entry, ending, approach_shot_number
    )
    select n.point_id, n.is_player1, n.match_id, n.entry, n.ending,
           n.approach_shot_number
      from net_play n
     order by n.point_id, n.is_player1
    on conflict (point_id, is_player1) do update set
      match_id             = excluded.match_id,
      entry                = excluded.entry,
      ending               = excluded.ending,
      approach_shot_number = excluded.approach_shot_number
    where (t.match_id, t.entry, t.ending, t.approach_shot_number)
      is distinct from
          (excluded.match_id, excluded.entry, excluded.ending,
           excluded.approach_shot_number)
    returning 1
  ),
  -- A point that became a replayed let, or a side no longer seen at the net.
  drop_labels as (
    delete from public.shot_labels t
     where t.match_id = any (p_match_ids)
       and not exists (select 1 from labels l where l.shot_id = t.shot_id)
    returning 1
  ),
  drop_play as (
    delete from public.point_net_play t
     where t.match_id = any (p_match_ids)
       and not exists (
         select 1 from net_play n
          where n.point_id = t.point_id and n.is_player1 = t.is_player1
       )
    returning 1
  )
  select (select count(*) from put_labels) + (select count(*) from put_play)
       + (select count(*) from drop_labels) + (select count(*) from drop_play)
    into written;

  return written;
end
$$;

comment on function public.rebuild_shot_labels(uuid[]) is
  'Recompute shot_labels and point_net_play for the given matches; returns the rows changed. Fired by the statement triggers on points and shots and by replace_shot_heights(). To change a rule, replace this function and rebuild every match.';

revoke all on function public.rebuild_shot_labels(uuid[]) from public, anon, authenticated;
grant execute on function public.rebuild_shot_labels(uuid[]) to service_role;

-- ── 4. Taking in a ball-paths file ──────────────────────────────────────────

create or replace function public.replace_shot_heights(
  p_match_id uuid,
  p_new_ball_model boolean,
  p_heights jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  is_trusted boolean;
begin
  -- Two deliveries for one match take turns.
  perform 1 from public.matches m where m.id = p_match_id for no key update;
  if not found then
    raise exception 'replace_shot_heights: match % not found', p_match_id;
  end if;

  delete from public.shot_heights h where h.match_id = p_match_id;
  insert into public.shot_heights (
    match_id, contact_time, peak_height_m, net_height_m, landed_over
  )
  select distinct on (r.contact_time)
         p_match_id, r.contact_time, r.peak_height_m, r.net_height_m,
         coalesce(r.landed_over, false)
    from jsonb_to_recordset(p_heights) as r (
      contact_time double precision, peak_height_m double precision,
      net_height_m double precision, landed_over boolean
    )
   where r.contact_time is not null and r.peak_height_m is not null
   order by r.contact_time;

  -- 0.85 m, not the net's 0.914 m, leaves room for the samples' spacing.
  insert into public.match_height_quality as q (
    match_id, new_ball_model, net_checked, net_too_low, measured_at
  )
  select p_match_id, p_new_ball_model, count(*),
         count(*) filter (where h.net_height_m < 0.85), now()
    from public.shot_heights h
   where h.match_id = p_match_id
     and h.landed_over and h.net_height_m is not null
  on conflict (match_id) do update set
    new_ball_model = excluded.new_ball_model,
    net_checked    = excluded.net_checked,
    net_too_low    = excluded.net_too_low,
    measured_at    = excluded.measured_at
  returning q.trusted into is_trusted;

  perform public.rebuild_shot_labels(array[p_match_id]);
  return is_trusted;
end
$$;

comment on function public.replace_shot_heights(uuid, boolean, jsonb) is
  'Store one match''s ball heights in place of any it had, judge them, and relabel its shots. Returns whether they are trusted. Service role only.';

revoke all on function public.replace_shot_heights(uuid, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.replace_shot_heights(uuid, boolean, jsonb) to service_role;

-- ── 5. Keeping the labels current ───────────────────────────────────────────
--
-- One rebuild per statement, for the matches it touched, as ask_point_facts
-- does. Both tables carry match_id, so one function serves both.

create or replace function ask_private.shot_labels_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.rebuild_shot_labels(
    (select array_agg(distinct c.match_id) from changed c));
  return null;
end
$$;
revoke all on function ask_private.shot_labels_changed() from public;

create trigger shot_labels_points_insert
  after insert on public.points
  referencing new table as changed
  for each statement execute function ask_private.shot_labels_changed();
create trigger shot_labels_points_update
  after update on public.points
  referencing new table as changed
  for each statement execute function ask_private.shot_labels_changed();
create trigger shot_labels_shots_insert
  after insert on public.shots
  referencing new table as changed
  for each statement execute function ask_private.shot_labels_changed();
create trigger shot_labels_shots_update
  after update on public.shots
  referencing new table as changed
  for each statement execute function ask_private.shot_labels_changed();
create trigger shot_labels_shots_delete
  after delete on public.shots
  referencing old table as changed
  for each statement execute function ask_private.shot_labels_changed();
-- No trigger for a deleted point: its shots go with it, and their delete
-- fires the one above.

-- ── 6. Existing matches ─────────────────────────────────────────────────────
--
-- Everything but the heights, which are in storage: the app sends those in
-- through replace_shot_heights().

do $$
declare
  labelled bigint;
  expected bigint;
begin
  perform public.rebuild_shot_labels(array(select m.id from public.matches m));
  select count(*) into labelled from public.shot_labels;
  select count(*) into expected
    from public.shots s
    join public.points p on p.id = s.point_id
   where not (p.flags ? 'let_replayed');
  if labelled <> expected then
    raise exception 'shot_labels backfill wrote % rows for % shots', labelled, expected;
  end if;
end
$$;
