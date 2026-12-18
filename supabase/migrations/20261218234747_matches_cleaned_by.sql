-- Clean match: who last cleaned a match in the film room, and when.
--
-- A save marks the points it touched (`self_cleaned`, `self_edited`), not
-- the person, so the report could only say "Cleaned". These three columns let
-- it say "Cleaned by you" to the cleaner and "Cleaned by <name>" to the
-- match's other readers. The name is kept as it was at the save: the report
-- then needs no read of another user's row, which row security would refuse
-- a teammate.
--
-- Only the save sets them, on the server (labels/clean-save.ts). `matches`
-- grants UPDATE to `authenticated`, so a guard refuses a client's own write:
-- nobody signs their name to a cleaning they did not make.

alter table public.matches
  add column if not exists cleaned_by uuid references auth.users (id) on delete set null,
  add column if not exists cleaned_by_name text,
  add column if not exists cleaned_at timestamptz;

comment on column public.matches.cleaned_by is
  'Who last saved a cleaning of this match in the film room. Set by the server only.';
comment on column public.matches.cleaned_by_name is
  'That person''s name as it was at the save, for "Cleaned by <name>" on the report.';
comment on column public.matches.cleaned_at is
  'When that cleaning was saved. Null on a match nobody has cleaned.';

create or replace function public.matches_guard_cleaned()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(
       nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
       ''
     ) not in ('authenticated', 'anon')
     and current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.cleaned_by is not null
       or new.cleaned_by_name is not null
       or new.cleaned_at is not null then
      raise exception 'Only a saved cleaning records who cleaned a match'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if new.cleaned_by is distinct from old.cleaned_by
     or new.cleaned_by_name is distinct from old.cleaned_by_name
     or new.cleaned_at is distinct from old.cleaned_at then
    raise exception 'Only a saved cleaning records who cleaned a match'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create or replace trigger zz_matches_guard_cleaned
  before insert or update on public.matches
  for each row execute function public.matches_guard_cleaned();

revoke all on function public.matches_guard_cleaned() from public, anon, authenticated;
