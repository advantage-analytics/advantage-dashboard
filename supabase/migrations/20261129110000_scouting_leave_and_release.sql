-- Scouting: leaving a team, deleting an account, and who may record a player.
--
-- 1 · leave_program() and release_my_account_from_programs()
--
-- Both re-point the caller's self-uploads from their login to their roster
-- profile, and both read "no player id in either seat, created by me" as a
-- self-upload. A scouting match is exactly that shape on purpose
-- (`matches_scouting_shape`: both seats NULL), so the re-point wrote the
-- profile into `player1_id`, the shape check refused the row, and the whole
-- call failed. A coach who also holds a roster profile, having uploaded one
-- scouting match, could then neither leave the program nor delete their
-- account.
--
-- Scouting film seats nobody of ours, the uploader included, so it is now
-- left out of the re-point: out of the CASE arm that reads empty seats and
-- out of the statement's WHERE, so it is not counted in `matches_repointed`
-- / `repointed` either. Nothing else changes. In particular the uploader
-- columns are still cleared on scouting rows (`matches.created_by`,
-- `processing_jobs.created_by`, `match_files.uploaded_by`): the program owns
-- its scouting film (20261125190000), and a creator who has left must not
-- keep the creator-only UPDATE and DELETE policies on it.
--
-- Each body is the latest one in this repository with those two lines added:
-- `leave_program` from 20260913203845, `release_my_account_from_programs`
-- from 20260901225216. No later migration here redefines either (the later
-- files that name them only call or describe them). `supabase/migrations/`
-- runs behind the live database, so before this is applied compare each body
-- with `pg_get_functiondef()` there and carry over anything live has that
-- this does not. `create or replace` keeps owner and grants; both are
-- restated.
--
-- 2 · record_scouted_player()
--
-- Refuses unless the program is `active`, the status rule
-- `scouting_upload_refusal()` applies before it lets the film be saved.
-- 20261129090000's body with that one check added after the staff test.
--
-- Other writers of `player1_id`, `player2_id`, `event_entry_id` and
-- `opponent_player_id` were read for the same fault and need no change:
-- `merge_program_players` re-points only rows whose seat IS the absorbed
-- profile (a scouting row's seats are NULL); the detach functions and the
-- event-delete trigger select by `event_entry_id`, which a scouting row never
-- has; claiming a profile, accepting an invitation and deleting a program
-- write no seat column. `attach_match_to_event_line` takes a match by id and
-- would set `event_entry_id` on a scouting match its creator passed in: the
-- shape check refuses that update, which is the right outcome with a raw
-- constraint message, and it blocks nothing else, so it is left as it is.

-- ── 1a · Leaving one program ───────────────────────────────────────────────

create or replace function public.leave_program(p_program_id uuid)
returns table (left_program boolean, profile_id uuid, matches_repointed integer)
language plpgsql
security definer
set search_path to ''
as $$
#variable_conflict use_column
declare
  v_uid     uuid := (select auth.uid());
  v_role    text;
  v_profile uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- Lock the membership row so two concurrent calls cannot both proceed.
  select pm.role into v_role
    from public.program_members pm
   where pm.program_id = p_program_id and pm.user_id = v_uid
   for update;

  if v_role = 'owner' then
    raise exception 'transfer ownership of this program before leaving it'
      using errcode = '42501';
  end if;

  select pp.id into v_profile
    from public.program_players pp
   where pp.program_id = p_program_id
     and pp.claimed_by_user_id = v_uid
     and pp.merged_into_id is null
   limit 1;

  left_program := false;
  profile_id := v_profile;
  matches_repointed := 0;

  if v_role is null and v_profile is null then
    return next;
    return;
  end if;

  if v_profile is not null then
    with moved as (
      update public.matches m
         set player1_id = case
               when m.player1_id = v_uid then v_profile
               when m.player1_id is null and m.player2_id is null
                    and not m.scouting
                    and m.created_by = v_uid then v_profile
               else m.player1_id end,
             player2_id = case when m.player2_id = v_uid then v_profile
                               else m.player2_id end
       where m.program_id = p_program_id
         -- Scouting film seats nobody of ours, the uploader included.
         and not m.scouting
         and (m.player1_id = v_uid or m.player2_id = v_uid
              or (m.player1_id is null and m.player2_id is null
                  and m.created_by = v_uid))
       returning m.id
    )
    select count(*) into matches_repointed from moved;
  end if;

  update public.processing_jobs pj set created_by = null
   where pj.created_by = v_uid
     and pj.match_id in (select m.id from public.matches m
                          where m.program_id = p_program_id);
  update public.match_files mf set uploaded_by = null
   where mf.uploaded_by = v_uid
     and mf.match_id in (select m.id from public.matches m
                          where m.program_id = p_program_id);
  update public.matches m set created_by = null
   where m.program_id = p_program_id and m.created_by = v_uid;

  if v_profile is not null then
    update public.program_players pp
       set claimed_by_user_id = null,
           claimed_at = null,
           updated_at = now()
     where pp.id = v_profile;
  end if;

  delete from public.program_members pm
   where pm.program_id = p_program_id and pm.user_id = v_uid;

  insert into public.program_audit_log
    (program_id, actor_user_id, action, subject_id, details)
  values
    (p_program_id, v_uid, 'member.left', v_profile,
     jsonb_build_object(
       'role', v_role,
       'matches_repointed', matches_repointed));

  left_program := true;
  return next;
end;
$$;

comment on function public.leave_program(uuid) is
  'A member leaves one program: re-points their self-uploads there to their roster '
  'profile, clears uploader columns on that program''s rows, un-claims the profile, '
  'drops the membership, audits member.left. Refuses owners (42501). No-op when not on it. '
  'Scouting film is never re-pointed: it seats nobody of ours.';

revoke execute on function public.leave_program(uuid) from public, anon;
grant  execute on function public.leave_program(uuid) to authenticated;

-- ── 1b · Deleting the account ──────────────────────────────────────────────

create or replace function public.release_my_account_from_programs()
returns table (program_id uuid, profile_id uuid, retained integer, repointed integer)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid   uuid := (select auth.uid());
  v_class text;
  r       record;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- An owner leaving would strand the program and every match kept here.
  -- Enforced in SQL so no caller can skip it; the page repeats the sentence.
  if exists (
    select 1 from public.program_members pm
     where pm.user_id = v_uid and pm.role = 'owner'
  ) then
    raise exception 'transfer ownership of your program before deleting your account'
      using errcode = '42501';
  end if;

  select u.class into v_class from public.users u where u.id = v_uid;

  -- Every program this person touches: a membership, a claimed profile, or
  -- a program-filed match. Programs in id order and a fixed statement order
  -- inside the loop, so two concurrent releases cannot lock in opposite
  -- orders.
  for r in
    select p.id as program_id,
           pp.id as profile_id,
           pm.role
      from public.programs p
      left join public.program_players pp
        on pp.program_id = p.id
       and pp.claimed_by_user_id = v_uid
       and pp.merged_into_id is null
      left join public.program_members pm
        on pm.program_id = p.id and pm.user_id = v_uid
     where pp.id is not null
        or pm.id is not null
        or exists (select 1 from public.matches m
                    where m.program_id = p.id and m.created_by = v_uid)
     order by p.id
  loop
    repointed := 0;

    -- Attribution columns only. A self-upload with no player id at all is
    -- the uploader's — the rule playerSide() already applies at read time.
    if r.profile_id is not null then
      with moved as (
        update public.matches m
           set player1_id = case
                 when m.player1_id = v_uid then r.profile_id
                 when m.player1_id is null and m.player2_id is null
                      and not m.scouting
                      and m.created_by = v_uid then r.profile_id
                 else m.player1_id end,
               player2_id = case when m.player2_id = v_uid then r.profile_id
                                 else m.player2_id end
         where m.program_id = r.program_id
           -- Scouting film seats nobody of ours, the uploader included.
           and not m.scouting
           and (m.player1_id = v_uid or m.player2_id = v_uid
                or (m.player1_id is null and m.player2_id is null
                    and m.created_by = v_uid))
         returning m.id
      )
      select count(*) into repointed from moved;
    end if;

    -- Uploader columns: the login is leaving; the rows are not.
    update public.processing_jobs pj set created_by = null
     where pj.created_by = v_uid
       and pj.match_id in (select m.id from public.matches m
                            where m.program_id = r.program_id);
    update public.match_files mf set uploaded_by = null
     where mf.uploaded_by = v_uid
       and mf.match_id in (select m.id from public.matches m
                            where m.program_id = r.program_id);
    update public.processing_usage pu set created_by = null
     where pu.created_by = v_uid
       and pu.account_type = 'program' and pu.account_id = r.program_id;
    with kept as (
      update public.matches m set created_by = null
       where m.program_id = r.program_id and m.created_by = v_uid
       returning m.id
    )
    select count(*) into retained from kept;

    -- The profile becomes coach-managed. class_year is filled only where the
    -- coach never recorded one; the login email is never written here.
    if r.profile_id is not null then
      update public.program_players pp
         set claimed_by_user_id = null,
             claimed_at = null,
             class_year = coalesce(pp.class_year, v_class),
             updated_at = now()
       where pp.id = r.profile_id;
    end if;

    delete from public.program_members pm
     where pm.program_id = r.program_id and pm.user_id = v_uid;

    -- actor_user_id is nulled by the FK when the login goes moments later;
    -- details.former_user_id is the durable reference.
    insert into public.program_audit_log
      (program_id, actor_user_id, action, subject_id, details)
    values
      (r.program_id, v_uid, 'member.account_deleted', r.profile_id,
       jsonb_build_object(
         'former_user_id', v_uid,
         'role', r.role,
         'matches_retained', retained,
         'matches_repointed', repointed));

    program_id := r.program_id;
    profile_id := r.profile_id;
    return next;
  end loop;
end;
$$;

comment on function public.release_my_account_from_programs() is
  'Account deletion, program side: re-points the caller''s self-uploads to their roster '
  'profile, clears uploader columns on program-filed rows, un-claims the profile, drops '
  'memberships, audits. Idempotent. Refuses owners (42501). '
  'Scouting film is never re-pointed: it seats nobody of ours.';

revoke execute on function public.release_my_account_from_programs() from public, anon;
grant  execute on function public.release_my_account_from_programs() to authenticated;

-- ── 2 · Recording a scouted player: active programs only ───────────────────

create or replace function public.record_scouted_player(
  p_program_id uuid,
  p_first_name text,
  p_last_name text,
  p_school_program_id uuid default null,
  p_school text default null,
  p_hand text default null,
  p_backhand text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_first  text := nullif(regexp_replace(btrim(coalesce(p_first_name, '')), '\s+', ' ', 'g'), '');
  v_last   text := nullif(regexp_replace(btrim(coalesce(p_last_name, '')), '\s+', ' ', 'g'), '');
  v_school text := nullif(regexp_replace(btrim(coalesce(p_school, '')), '\s+', ' ', 'g'), '');
  v_hand   text := nullif(btrim(coalesce(p_hand, '')), '');
  v_back   text := nullif(btrim(coalesce(p_backhand, '')), '');
  v_id     uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  if p_program_id is null or not public.is_program_staff(p_program_id) then
    raise exception 'not authorized to record scouted players for this program'
      using errcode = '42501';
  end if;

  -- Only an active program scouts: `scouting_upload_refusal()`'s approval
  -- step, so a team that could not save the film cannot record its players
  -- either. A claim awaiting approval, a suspended program and an unclaimed
  -- one are all refused.
  if not exists (
    select 1 from public.programs p
     where p.id = p_program_id
       and p.status = 'active'
  ) then
    raise exception 'scouted players can only be recorded for an active program'
      using errcode = '42501';
  end if;

  if v_last is null then
    raise exception 'a scouted player needs a name' using errcode = '22023';
  end if;

  -- Our own players are roster rows, never scouted ones.
  if p_school_program_id = p_program_id then
    raise exception 'a program does not scout its own players'
      using errcode = '22023';
  end if;

  if v_hand is not null and v_hand not in ('right', 'left') then
    raise exception 'hand is right or left' using errcode = '22023';
  end if;
  if v_back is not null and v_back not in ('one-handed', 'two-handed') then
    raise exception 'backhand is one-handed or two-handed' using errcode = '22023';
  end if;

  -- A directory school wins and nulls the typed one.
  if p_school_program_id is not null then
    v_school := null;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('scouted_players:' || p_program_id::text, 0));

  select sp.id
    into v_id
    from public.scouted_players sp
   where sp.program_id = p_program_id
     and sp.name_key = lower(btrim(coalesce(v_first, '') || ' ' || v_last))
     and sp.school_program_id is not distinct from p_school_program_id
     and sp.school_key is not distinct from lower(v_school)
   order by sp.created_at, sp.id
   limit 1;

  if v_id is not null then
    update public.scouted_players sp
       set hand       = coalesce(sp.hand, v_hand),
           backhand   = coalesce(sp.backhand, v_back),
           updated_at = now()
     where sp.id = v_id
       and (
         (sp.hand is null and v_hand is not null)
         or (sp.backhand is null and v_back is not null)
       );
    return v_id;
  end if;

  insert into public.scouted_players
    (program_id, school_program_id, school, first_name, last_name, hand, backhand, created_by)
  values
    (p_program_id, p_school_program_id, v_school, v_first, v_last, v_hand, v_back, v_uid)
  on conflict do nothing
  returning id into v_id;

  -- Unreachable under the lock above; kept so a writer that ever bypasses it
  -- is answered with the row that won, never with an error.
  if v_id is null then
    select sp.id
      into v_id
      from public.scouted_players sp
     where sp.program_id = p_program_id
       and sp.name_key = lower(btrim(coalesce(v_first, '') || ' ' || v_last))
       and sp.school_program_id is not distinct from p_school_program_id
       and sp.school_key is not distinct from lower(v_school)
     order by sp.created_at, sp.id
     limit 1;
  end if;

  return v_id;
end;
$$;

comment on function public.record_scouted_player(uuid, text, text, uuid, text, text, text) is
  'Returns the id of p_program_id''s scouted_players row for this name at this school, creating it when there is none. Owner, coach or staff of p_program_id only, and only while the program is active. Converges on school plus name without case or inner whitespace; fills hand and backhand only where the row has none.';

revoke all on function public.record_scouted_player(uuid, text, text, uuid, text, text, text)
  from public, anon, service_role;
grant execute on function public.record_scouted_player(uuid, text, text, uuid, text, text, text)
  to authenticated;

-- ── A renamed seat is no longer the person it was recorded as ──────────────

-- The seat id says WHO is in the seat; the name says it in words. A rename
-- that leaves the id behind files one player's film on another's profile. The
-- match route clears the id itself; this covers every other writer (the MCP
-- connector's update_match, a service role, SQL). Case and spacing are a
-- respelling, not a rename. Spacing includes the non-breaking space, as it
-- does in normalizedPersonName(), so the route and this rule agree. A write that sets a different id in the
-- same statement is believed.
create or replace function public.matches_release_renamed_scouted_seat()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.scouted_player1_id is not null
     and new.scouted_player1_id is not distinct from old.scouted_player1_id
     and lower(btrim(regexp_replace(translate(coalesce(new.player1_name, ''), chr(160), ' '), '\s+', ' ', 'g')))
         is distinct from
         lower(btrim(regexp_replace(translate(coalesce(old.player1_name, ''), chr(160), ' '), '\s+', ' ', 'g')))
  then
    new.scouted_player1_id := null;
  end if;
  if new.scouted_player2_id is not null
     and new.scouted_player2_id is not distinct from old.scouted_player2_id
     and lower(btrim(regexp_replace(translate(coalesce(new.player2_name, ''), chr(160), ' '), '\s+', ' ', 'g')))
         is distinct from
         lower(btrim(regexp_replace(translate(coalesce(old.player2_name, ''), chr(160), ' '), '\s+', ' ', 'g')))
  then
    new.scouted_player2_id := null;
  end if;
  return new;
end;
$$;

comment on function public.matches_release_renamed_scouted_seat() is
  'Clears a scouting seat''s scouted_players id when that seat''s name changes to a different name and the id was not set in the same write.';

revoke all on function public.matches_release_renamed_scouted_seat()
  from public, anon, authenticated;

create or replace trigger matches_release_renamed_scouted_seat
  before update of player1_name, player2_name
  on public.matches
  for each row execute function public.matches_release_renamed_scouted_seat();
