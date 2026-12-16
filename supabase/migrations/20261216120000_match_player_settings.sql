-- Per-match control over what players see, and the team's match scope
-- (work/saved-point-folders/02_design/output/design.md, "Data model" and
-- "Access rules"; plan step 23):
--
--   * `match_player_settings`: one optional row per match. Its two
--     `players_see_*` columns are null for "follow the team"
--     (`programs.players_see_insights`), true or false to override it for
--     this match. `held_from_players` keeps the whole match to coaches and
--     staff. A match with no row follows the team and is not held.
--   * `programs.players_match_scope`: 'all' (players see every match of the
--     team, today's behaviour and the default) or 'own' (a player sees only
--     the matches they played in).
--
-- A side table, not columns on `matches`, so the match access rule
-- (`can_read_match()`, the `matches` SELECT policy, `visible_match_ids()`,
-- `ask.my_matches()`, `ask.my_match_ids()`) and the `matches` column grants
-- are untouched. Nothing here changes who can read a match: hiding is done by
-- the app's loaders and components (design decision 6), which read these
-- values. Row security does not read them.
--
-- This file only adds: one table with its policy and grants, one column with
-- a constant default and its check, and two functions. It changes no existing
-- column, policy, constraint, grant or function, and grants nothing to `anon`.
--
-- The table
-- ---------
-- READ (`to authenticated`): the match's workspace, meaning a member of the
-- match's program, or the creator of a personal match. A player reads the
-- row, a held one included: the loader that hides the match from them runs as
-- them and has to see the flag. The workspace, not everyone who can see the
-- match: `visible_match_ids()` also admits a user who claimed the OPPONENT's
-- player profile, so the policy is written over `matches` with
-- `user_program_ids()` and that function is never called (the 2026-11-04
-- notes review, as for `match_playlists`).
--
-- Set-based: `match_id in (select …)` does not depend on the row, so Postgres
-- builds it once per statement. The subquery also runs under the caller's own
-- `matches` row security, which can only narrow it: a player does not read
-- the settings of scouting film they cannot read.
--
-- WRITE: nobody directly. `authenticated` holds SELECT only and there is no
-- INSERT, UPDATE or DELETE policy. `set_match_player_settings` is the one
-- write path: staff (owner, coach or staff) of the match's own program. A
-- personal match has no players to hide anything from, so it is refused with
-- everything else that is not the caller's team match. The function stores
-- all three values at once: the caller sends the state it wants, and null for
-- either `players_see_*` argument puts that one back to "follow the team".
-- A null `p_held_from_players` reads as false.
--
-- No audit row for a match's settings: `program_audit_log_action_check` has
-- no action that fits, and adding one means dropping and re-adding that
-- constraint, which is not this file's to change.
--
-- `match_id` is the primary key and the only foreign key, so there is no
-- further index to add.
--
-- The team column
-- ---------------
-- `programs` has no UPDATE grant for `authenticated`, so the column is
-- written only by `set_program_players_match_scope`, which is
-- `set_program_players_see_insights` (20261216040000) with the column
-- swapped: any staff of THAT program, the row locked, nothing written when
-- nothing changes, one 'program.details_changed' audit row when something
-- does, in that action's own shape. A value other than 'all' or 'own' is
-- refused with 22023 before anything is read.
--
-- `anon` and `authenticated` hold SELECT on the whole `programs` table, so
-- the new column is readable wherever the row is, as `players_see_insights`
-- is.
--
-- Adding the column takes a brief ACCESS EXCLUSIVE lock on `programs`. The
-- default is a constant, so there is no table rewrite; the check is verified
-- with one pass over a small table.
--
-- One-shot, not re-runnable: it fails on an existing object and replaces
-- nothing.
--
-- Rollback:
--   drop function public.set_match_player_settings(uuid, boolean, boolean, boolean);
--   drop function public.set_program_players_match_scope(uuid, text);
--   drop table public.match_player_settings;
--   alter table public.programs drop column players_match_scope;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. match_player_settings
-- ─────────────────────────────────────────────────────────────────────────────

create table public.match_player_settings (
  match_id                   uuid primary key references public.matches (id) on delete cascade,
  players_see_statistics     boolean,
  players_see_visualizations boolean,
  held_from_players          boolean not null default false
);

comment on table public.match_player_settings is
  'What players see on one match. No row means: follow the team, not held. Read by the match''s workspace; written only through set_match_player_settings (program staff). The app''s loaders apply it, row security on matches does not.';
comment on column public.match_player_settings.players_see_statistics is
  'Null follows programs.players_see_insights; true or false overrides it for this match.';
comment on column public.match_player_settings.players_see_visualizations is
  'Null follows programs.players_see_insights; true or false overrides it for this match.';
comment on column public.match_player_settings.held_from_players is
  'True keeps the match to coaches and staff. Applied on screen by the loaders, not by row security.';

alter table public.match_player_settings enable row level security;

revoke all on public.match_player_settings from public, anon, authenticated;
grant select on public.match_player_settings to authenticated;
grant all on public.match_player_settings to service_role;

create policy "The match's workspace reads its player settings"
  on public.match_player_settings for select to authenticated
  using (
    match_id in (
      select m.id
        from public.matches m
       where (m.program_id is null and m.created_by = (select auth.uid()))
          or m.program_id in (select public.user_program_ids())
    )
  );

-- The one write path. SECURITY DEFINER, so it checks the caller itself: staff
-- of the match's own program. It has no signed-out or service-role use: with
-- no user id `is_program_staff` is false and it refuses.
create function public.set_match_player_settings(
  p_match_id uuid,
  p_players_see_statistics boolean,
  p_players_see_visualizations boolean,
  p_held_from_players boolean
)
returns public.match_player_settings
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_row public.match_player_settings;
begin
  -- One answer for "no such match", "a personal match" and "not your team's",
  -- so the function does not say which match ids exist.
  if not exists (
    select 1
      from public.matches m
     where m.id = p_match_id
       and m.program_id is not null
       and public.is_program_staff(m.program_id)
  ) then
    raise exception 'Only team staff can change what players see on this match.'
      using errcode = '42501';
  end if;

  insert into public.match_player_settings as s (
    match_id,
    players_see_statistics,
    players_see_visualizations,
    held_from_players
  )
  values (
    p_match_id,
    p_players_see_statistics,
    p_players_see_visualizations,
    coalesce(p_held_from_players, false)
  )
  on conflict (match_id) do update
     set players_see_statistics = excluded.players_see_statistics,
         players_see_visualizations = excluded.players_see_visualizations,
         held_from_players = excluded.held_from_players
  returning s.* into v_row;

  return v_row;
end;
$function$;

comment on function public.set_match_player_settings(uuid, boolean, boolean, boolean) is
  'Stores one match''s player settings (insert or update) and returns the row. Null for either players_see_* argument means follow the team; a null held flag reads as false. The caller must be staff of the match''s program (is_program_staff), else 42501; a personal match is refused the same way.';

revoke execute on function public.set_match_player_settings(uuid, boolean, boolean, boolean) from public, anon;
grant execute on function public.set_match_player_settings(uuid, boolean, boolean, boolean) to authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. programs.players_match_scope
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.programs
  add column players_match_scope text not null default 'all'
  constraint programs_players_match_scope_check check (players_match_scope in ('all', 'own'));

comment on column public.programs.players_match_scope is
  'Team default: ''all'' lets players see every match of the team, ''own'' only the matches they played in. Staff always see all. Applied by the app''s loaders. Written by set_program_players_match_scope.';

create function public.set_program_players_match_scope(
  p_program_id uuid,
  p_scope text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_before text;
begin
  if p_scope is null or p_scope not in ('all', 'own') then
    raise exception 'players_match_scope must be ''all'' or ''own'''
      using errcode = '22023';
  end if;

  -- Any staff of THIS program: owner, coach or staff, as for
  -- set_program_players_see_insights.
  if not public.is_program_staff(p_program_id) then
    raise exception 'not authorized to change this program'
      using errcode = '42501';
  end if;

  select p.players_match_scope into v_before
    from public.programs p
   where p.id = p_program_id
     for no key update;

  if not found then
    raise exception 'program not found' using errcode = 'P0002';
  end if;

  if v_before is not distinct from p_scope then
    return;
  end if;

  update public.programs
     set players_match_scope = p_scope
   where id = p_program_id;

  insert into public.program_audit_log (program_id, actor_user_id, action, details)
  values (
    p_program_id,
    (select auth.uid()),
    'program.details_changed',
    jsonb_build_object(
      'changed',
      jsonb_build_object(
        'players_match_scope',
        jsonb_build_object('from', v_before, 'to', p_scope)
      )
    )
  );
end;
$function$;

comment on function public.set_program_players_match_scope(uuid, text) is
  'Sets programs.players_match_scope to ''all'' or ''own'' (22023 for anything else). The caller must be staff of that program (is_program_staff), else 42501. Writes one program.details_changed audit row when the value moves, none when it does not.';

revoke execute on function public.set_program_players_match_scope(uuid, text) from public, anon;
grant execute on function public.set_program_players_match_scope(uuid, text) to authenticated, service_role;
