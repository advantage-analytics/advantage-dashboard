-- Drop shots landed at 35 to 41 mph become unknown (2026-12-30).
--
-- Of 8 such balls watched on video, 3 were drop shots, 1 could pass and 4 were
-- not. At 35 mph or slower, all 10 watched were. So 35 is the limit for a yes,
-- and the band above it stays null: neither counted nor ruled out.
--
-- One branch of rebuild_shot_labels() changes, so it is edited in place. The
-- rest of the function is 20261230203551's; the check stops the migration if
-- that text is not there exactly once.

set local lock_timeout = '5s';

do $patch$
declare
  def text := pg_get_functiondef('public.rebuild_shot_labels(uuid[])'::regprocedure);
  old_rule constant text := 'else abs(m.landing_y - 11.885) <= 4';
  new_rule constant text := 'when abs(m.landing_y - 11.885) > 4 then false
             -- Drop shots and ordinary short slices overlap here.
             when m.speed_mph > 35 then null
             else true';
begin
  if (length(def) - length(replace(def, old_rule, ''))) <> length(old_rule) then
    raise exception 'rebuild_shot_labels() is not the version this migration edits';
  end if;
  execute replace(def, old_rule, new_rule);
end
$patch$;

comment on column public.shot_labels.is_drop_shot is
  'Backspin ball struck 7 to 13 m from the net, not the return, landed within 4 m of it at 35 mph or slower. Null when it cannot be told: landed short at 35 to 41 mph, slow into the net, or not measured. Checked on 40 balls watched on video.';

select public.rebuild_shot_labels(array(select m.id from public.matches m));
