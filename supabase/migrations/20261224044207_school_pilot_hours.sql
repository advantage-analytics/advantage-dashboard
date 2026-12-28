-- School pilots: hours a month per team, and an admin-only record beside them
--
-- APPLIED LIVE 2026-12-24 (UTC) as 20261224044207, before the code that reads
-- it. On a database without it the code treats the missing tables as "no hours
-- set" (75 a month for everyone), and Admin › Pilots › Schools cannot save.
--
-- PROVENANCE. Read from the LIVE database on 2026-12-23, not from this folder:
-- `programs`' pilot columns, `program_plans` (policy and column grants),
-- `program_audit_log_action_check`, `is_admin()`, `user_program_ids()`, and
-- `admin_set_pilot_end`, `admin_set_pilot_eligible`, `admin_end_pilot`. None
-- of those functions changes here.
--
-- What it adds:
--   program_pilot_hours      a team's own pilot hours a month, 1 to 75. No row
--                            means 75. A member reads their own team's row.
--   program_pilot_admin      the last day the vendor covers the team, and a
--                            private note. No client role can read it.
--   program_pilot_admin_log  who changed either of those, and from what. Kept
--                            out of `program_audit_log`, which a team's own
--                            staff can read.
--   admin_save_school_pilot  the one write: hours, last day, free-until date
--                            and note in a single transaction, for a running
--                            pilot or to start one.
--
-- WHY NOT COLUMNS ON `programs`. That table is selectable by `anon` and
-- `authenticated`, and college rows are readable signed out (the directory),
-- so a column there would be public.
--
-- WHEN THE HOURS COUNT. From 2027-01-01 00:00 UTC, decided in the app
-- (`allowanceFor()` in src/lib/services/splitstep/allowance.ts). Until then
-- every pilot keeps the beta's 75. The reservation functions take the cap as an
-- argument from the app, so none of them changes.
--
-- RE-RUNNABLE. `if not exists`, `create or replace`, guarded policy, restated
-- grants, and an assertion block.

-- ── program_pilot_hours ────────────────────────────────────────────────────

create table if not exists public.program_pilot_hours (
  program_id    uuid primary key references public.programs (id) on delete cascade,
  monthly_hours integer not null
    constraint program_pilot_hours_range_check
    check (monthly_hours between 1 and 75),
  set_by        uuid references auth.users (id) on delete set null,
  set_at        timestamptz not null default now()
);

comment on table public.program_pilot_hours is
  'A team''s own pilot hours a month, from 2027-01-01; no row = 75. Written only by admin_save_school_pilot. Members read their own team''s row, less set_by and set_at.';

alter table public.program_pilot_hours enable row level security;

revoke all on public.program_pilot_hours from public, anon, authenticated;
grant select (program_id, monthly_hours) on public.program_pilot_hours to authenticated;
grant all on public.program_pilot_hours to service_role;

do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public'
       and tablename = 'program_pilot_hours'
       and policyname = 'Pilot hours are readable by the program''s members and by admins'
  ) then
    create policy "Pilot hours are readable by the program's members and by admins"
      on public.program_pilot_hours
      for select
      to authenticated
      using (
        program_id in (select public.user_program_ids())
        or (select public.is_admin())
      );
  end if;
end;
$$;

-- ── program_pilot_admin and its log ────────────────────────────────────────
--
-- Row level security with no policy, and no grant to a client role: the admin
-- pages read both through the service role, after their own admin check.

create table if not exists public.program_pilot_admin (
  program_id uuid primary key references public.programs (id) on delete cascade,
  free_until date,
  note       text
    constraint program_pilot_admin_note_length_check check (char_length(note) <= 280),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

comment on table public.program_pilot_admin is
  'Admin-only facts about a team''s pilot. Never shown to the team. Written only by admin_save_school_pilot.';
comment on column public.program_pilot_admin.free_until is
  'Last day the video vendor covers this team, inclusive. Null = not known.';

alter table public.program_pilot_admin enable row level security;
revoke all on public.program_pilot_admin from public, anon, authenticated;
grant all on public.program_pilot_admin to service_role;

create table if not exists public.program_pilot_admin_log (
  id            bigint generated always as identity primary key,
  program_id    uuid not null references public.programs (id) on delete cascade,
  actor_user_id uuid references auth.users (id) on delete set null,
  details       jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);

comment on table public.program_pilot_admin_log is
  'Changes to program_pilot_admin. Separate from program_audit_log because a team''s staff can read that one.';

create index if not exists program_pilot_admin_log_program_id_idx
  on public.program_pilot_admin_log (program_id, created_at desc);

alter table public.program_pilot_admin_log enable row level security;
revoke all on public.program_pilot_admin_log from public, anon, authenticated;
grant all on public.program_pilot_admin_log to service_role;

-- ── Audit vocabulary ───────────────────────────────────────────────────────
--
-- `program_audit_log_action_check`, read live 2026-12-23. Every value is kept,
-- in live's order. Added: 'pilot.hours_changed'.

do $$
begin
  if exists (
    select 1 from pg_constraint
     where conname = 'program_audit_log_action_check'
       and conrelid = 'public.program_audit_log'::regclass
  ) then
    alter table public.program_audit_log
      drop constraint program_audit_log_action_check;
  end if;

  alter table public.program_audit_log
    add constraint program_audit_log_action_check check (action = any (array[
      'player.added', 'player.updated', 'player.archived', 'player.claimed',
      'player.merged', 'invite.created', 'invite.revoked', 'invite.accepted',
      'member.removed', 'member.role_changed', 'seats.changed',
      'member.account_deleted', 'lineup.set', 'ownership.transferred',
      'event.deleted', 'player.restored', 'match.attached', 'member.left',
      'program.conference_changed', 'console.result_added',
      'console.analysis_attached', 'join_request.approved',
      'join_request.declined', 'pilot.end_changed', 'pilot.ended',
      'program.details_changed', 'member.upload_changed',
      'program.crest_changed', 'console.submission_reconciled',
      'match.detached', 'match.round_changed', 'pilot.eligibility_changed',
      'join_link.created', 'join_link.revoked', 'join_link.accepted',
      'join_link.mode_changed', 'program.video_sharing_changed',
      'match.opponent_team_changed', 'plan.set', 'plan.cleared',
      'pilot.hours_changed'
    ]));
end;
$$;

-- ── admin_save_school_pilot ────────────────────────────────────────────────
--
-- `p_start = false` edits the pilot of a team that has one. `p_start = true`
-- puts a team on one and needs the hours spelled out; it refuses a team whose
-- pilot is running, so a second click cannot overwrite the first.
--
-- `p_monthly_hours` null means 75, stored as no row. `p_ends_on` is the last
-- day, inclusive, UTC, and never after 2027-05-31 (`PILOT_LATEST_END`). A last
-- day that is not changing may already have passed, so a note can be added to
-- a pilot that is over; that leaves `pilot_ended_at` alone. A new last day
-- clears it, as `admin_set_pilot_end` does, which starts the pilot again.
--
-- One log row per fact that changed, so saving the same values again writes
-- nothing. Hours and last day go to `program_audit_log`; the free-until date and
-- the note go only to `program_pilot_admin_log`.

create or replace function public.admin_save_school_pilot(
  p_program_id    uuid,
  p_monthly_hours integer,
  p_ends_on       date,
  p_free_until    date default null,
  p_note          text default null,
  p_start         boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_program   record;
  v_admin     record;
  v_hours     integer;
  v_uid       uuid := (select auth.uid());
  v_today     constant date := (now() at time zone 'utc')::date;
  v_latest    constant date := date '2027-05-31';
  v_new_hours integer := nullif(p_monthly_hours, 75);
  v_note      text := nullif(btrim(coalesce(p_note, '')), '');
  v_free_until date := p_free_until;
  v_start     boolean := coalesce(p_start, false);
  v_new_end   boolean;
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  if p_program_id is null then
    raise exception 'Program id is required.' using errcode = '22023';
  end if;
  if p_ends_on is null then
    raise exception 'A last day is required.' using errcode = '22023';
  end if;
  if p_ends_on > v_latest then
    raise exception 'A pilot cannot run past May 31, 2027.' using errcode = '22023';
  end if;
  if p_monthly_hours is not null and p_monthly_hours not between 1 and 75 then
    raise exception 'Hours a month must be from 1 to 75.' using errcode = '22023';
  end if;
  if v_start and p_monthly_hours is null then
    raise exception 'Hours a month are required to start a pilot.' using errcode = '22023';
  end if;
  if char_length(v_note) > 280 then
    raise exception 'Keep the note to 280 characters.' using errcode = '22023';
  end if;

  select p.pilot_eligible, p.pilot_ends_on, p.pilot_ended_at
    into v_program
    from public.programs p
   where p.id = p_program_id
     for no key update;

  if not found then
    raise exception 'Program % not found', p_program_id using errcode = 'P0002';
  end if;

  if v_start then
    if v_program.pilot_eligible
       and v_program.pilot_ended_at is null
       and v_program.pilot_ends_on >= v_today then
      raise exception 'This team is already on a pilot.' using errcode = '22023';
    end if;
  elsif not v_program.pilot_eligible then
    raise exception 'This team is not on a pilot.' using errcode = '22023';
  end if;

  v_new_end := p_ends_on is distinct from v_program.pilot_ends_on
            or (v_start and v_program.pilot_ended_at is not null);

  if (v_new_end or v_start) and p_ends_on < v_today then
    raise exception 'That last day has already passed.' using errcode = '22023';
  end if;

  if v_start and not v_program.pilot_eligible then
    insert into public.program_audit_log (program_id, actor_user_id, action, subject_id, details)
    values (p_program_id, v_uid, 'pilot.eligibility_changed', null,
      jsonb_build_object('from', false, 'to', true, 'by_admin', true,
                         'stamped', true, 'ends_on', p_ends_on));
  end if;

  if v_new_end then
    insert into public.program_audit_log (program_id, actor_user_id, action, subject_id, details)
    values (p_program_id, v_uid, 'pilot.end_changed', null,
      jsonb_build_object('from', v_program.pilot_ends_on, 'to', p_ends_on,
                         'cleared_ended_at', v_program.pilot_ended_at is not null,
                         'by_admin', true));
  end if;

  if v_new_end or v_start then
    update public.programs
       set pilot_eligible    = true,
           pilot_ends_on     = p_ends_on,
           pilot_ended_at    = null,
           pilot_approved_by = case when v_start then v_uid else pilot_approved_by end,
           pilot_approved_at = case when v_start then now() else pilot_approved_at end,
           updated_at        = now()
     where id = p_program_id;
  end if;

  select h.monthly_hours into v_hours
    from public.program_pilot_hours h
   where h.program_id = p_program_id;

  if v_hours is distinct from v_new_hours then
    insert into public.program_audit_log (program_id, actor_user_id, action, subject_id, details)
    values (p_program_id, v_uid, 'pilot.hours_changed', null,
      jsonb_build_object('from', coalesce(v_hours, 75), 'to', coalesce(v_new_hours, 75),
                         'by_admin', true));

    if v_new_hours is null then
      delete from public.program_pilot_hours where program_id = p_program_id;
    else
      insert into public.program_pilot_hours (program_id, monthly_hours, set_by, set_at)
      values (p_program_id, v_new_hours, v_uid, now())
      on conflict (program_id) do update
         set monthly_hours = excluded.monthly_hours,
             set_by        = excluded.set_by,
             set_at        = excluded.set_at;
    end if;
  end if;

  -- Both null when the team has no row yet.
  select a.free_until, a.note into v_admin
    from public.program_pilot_admin a
   where a.program_id = p_program_id;

  -- Start a pilot asks without showing what is stored, so a field left blank
  -- keeps it. Edit shows both, so there a blank clears.
  if v_start then
    v_free_until := coalesce(v_free_until, v_admin.free_until);
    v_note       := coalesce(v_note, v_admin.note);
  end if;

  if v_admin.free_until is distinct from v_free_until
     or v_admin.note is distinct from v_note then
    insert into public.program_pilot_admin_log (program_id, actor_user_id, details)
    values (p_program_id, v_uid,
      case when v_admin.free_until is distinct from v_free_until
           then jsonb_build_object('free_until',
                  jsonb_build_object('from', v_admin.free_until, 'to', v_free_until))
           else '{}'::jsonb end
      || case when v_admin.note is distinct from v_note
              then jsonb_build_object('note',
                     jsonb_build_object('from', v_admin.note, 'to', v_note))
              else '{}'::jsonb end);

    insert into public.program_pilot_admin (program_id, free_until, note, updated_by, updated_at)
    values (p_program_id, v_free_until, v_note, v_uid, now())
    on conflict (program_id) do update
       set free_until = excluded.free_until,
           note       = excluded.note,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at;
  end if;
end;
$function$;

revoke execute on function public.admin_save_school_pilot(uuid, integer, date, date, text, boolean) from public, anon;
grant  execute on function public.admin_save_school_pilot(uuid, integer, date, date, text, boolean) to authenticated, service_role;

-- ── Assertions ─────────────────────────────────────────────────────────────

do $$
declare
  v_fn    text := 'public.admin_save_school_pilot(uuid, integer, date, date, text, boolean)';
  v_table text;
  v_role  text;
begin
  foreach v_table in array array[
    'public.program_pilot_hours', 'public.program_pilot_admin',
    'public.program_pilot_admin_log'
  ] loop
    if not (select c.relrowsecurity from pg_class c where c.oid = v_table::regclass) then
      raise exception '% has no row level security', v_table;
    end if;
    if has_any_column_privilege('anon', v_table, 'SELECT') then
      raise exception '% is readable signed out', v_table;
    end if;
    foreach v_role in array array['anon', 'authenticated'] loop
      if has_any_column_privilege(v_role, v_table, 'INSERT')
         or has_any_column_privilege(v_role, v_table, 'UPDATE')
         or has_table_privilege(v_role, v_table, 'DELETE')
         or has_table_privilege(v_role, v_table, 'TRUNCATE') then
        raise exception '% is writable by %', v_table, v_role;
      end if;
    end loop;
  end loop;

  if has_any_column_privilege('authenticated', 'public.program_pilot_admin', 'SELECT')
     or has_any_column_privilege('authenticated', 'public.program_pilot_admin_log', 'SELECT') then
    raise exception 'the admin-only pilot record is readable by clients';
  end if;
  if not has_column_privilege('authenticated', 'public.program_pilot_hours', 'monthly_hours', 'SELECT')
     or has_column_privilege('authenticated', 'public.program_pilot_hours', 'set_by', 'SELECT') then
    raise exception 'program_pilot_hours has the wrong column grants';
  end if;

  if has_function_privilege('anon', v_fn, 'EXECUTE') then
    raise exception '% is executable signed out', v_fn;
  end if;
  if not has_function_privilege('authenticated', v_fn, 'EXECUTE') then
    raise exception '% is not executable by a signed-in admin', v_fn;
  end if;
end;
$$;
