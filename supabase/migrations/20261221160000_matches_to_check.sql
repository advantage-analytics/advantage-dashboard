-- Check match: how much of a match is left to check, as one stored number.
--
-- The film room works out "3 to check" from a match's points each time it
-- opens. The report's flag and the Matches list need the same number without
-- loading every point of every match, so the server keeps it here: written
-- when an analysis is published and again by each saved check
-- (labels/to-check.ts). Null means nobody has counted yet, and readers fall
-- back to what they showed before.
--
-- Only the server writes it. `matches` grants UPDATE to `authenticated`, so a
-- guard refuses a client's own write, as it does for `cleaned_by`: the number
-- decides whether a match reads as needing a look, and nobody edits that by
-- hand.

alter table public.matches
  add column if not exists to_check integer
    check (to_check is null or to_check >= 0);

comment on column public.matches.to_check is
  'Points and games left to check in the film room (Check match). Null until counted. Set by the server only.';

create or replace function public.matches_guard_to_check()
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
    if new.to_check is not null then
      raise exception 'Only the server counts what is left to check'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if new.to_check is distinct from old.to_check then
    raise exception 'Only the server counts what is left to check'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

create or replace trigger zz_matches_guard_to_check
  before insert or update on public.matches
  for each row execute function public.matches_guard_to_check();

revoke all on function public.matches_guard_to_check() from public, anon, authenticated;
