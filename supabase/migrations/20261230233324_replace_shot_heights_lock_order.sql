-- Heights and a save of the same match take turns (2026-12-30).
--
-- replace_shot_heights() locked the match row first, then read the points and
-- wrote labels that point at the shots. save_match_check() locks points, then
-- shots, the version and the match, so the two could deadlock. A writer that changes
-- points without the match lock could also commit in between, and its labels
-- would be replaced by ones worked out from the old points.
--
-- Now it takes the same locks in the same order. Only the opening of the
-- function changes, so it is edited in place; the check stops the migration if
-- that text is not there exactly once.

set local lock_timeout = '5s';

do $patch$
declare
  def text := pg_get_functiondef(
    'public.replace_shot_heights(uuid, boolean, jsonb)'::regprocedure);
  old_lock constant text := '  -- Two deliveries for one match take turns.
';
  new_lock constant text := '  -- The locks save_match_check() takes, in its order, so neither deadlocks and
  -- the labels are worked out from points nobody is still changing.
  perform 1 from public.points p
    where p.match_id = p_match_id order by p.id for share;
  perform 1 from public.shots s
    where s.point_id in (
      select p.id from public.points p where p.match_id = p_match_id
    ) order by s.id for share;
  -- Rows being inserted cannot be locked above; their writer holds this one.
  perform 1 from public.match_points_versions v
    where v.match_id = p_match_id for update;
';
begin
  if (length(def) - length(replace(def, old_lock, ''))) <> length(old_lock) then
    raise exception 'replace_shot_heights() is not the version this migration edits';
  end if;
  execute replace(def, old_lock, new_lock);
end
$patch$;

-- A peak of 0 is a height the vendor never gave, stored before measureShotHeights
-- left those out. Without it the ball is unknown, not a normal one.
do $clean$
declare
  ids uuid[];
begin
  with gone as (
    delete from public.shot_heights h where h.peak_height_m <= 0
    returning h.match_id
  )
  select array_agg(distinct g.match_id) into ids from gone g;
  -- Those balls also counted as too low at the net, so judge the file again.
  -- Its own statement, as is the rebuild: neither may see the deleted heights.
  update public.match_height_quality q
     set net_checked = c.checked, net_too_low = c.too_low
    from (
      select i.match_id,
             count(h.net_height_m) as checked,
             count(*) filter (where h.net_height_m < 0.85) as too_low
        from unnest(ids) as i (match_id)
        left join public.shot_heights h
          on h.match_id = i.match_id and h.landed_over
       group by i.match_id
    ) c
   where q.match_id = c.match_id;
  perform public.rebuild_shot_labels(ids);
end
$clean$;
