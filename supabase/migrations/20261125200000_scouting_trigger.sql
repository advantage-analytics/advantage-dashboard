-- Scouting inserts: who may create one, and what the row is stamped with.
--
-- A scouting match has no athlete, so `upload_eligibility_refusal()`'s athlete
-- step has nothing to ask. Its first three steps still apply, and scouting adds
-- two rules of its own:
--
--   personal   refused. The shape check allows a scouting match with no
--              program so a personal plan can scout later; this is what
--              refuses it today.
--   player     refused outright, whatever the program's upload policy says.
--              A player cannot read the program's scouting film
--              (`can_read_match`), so they do not add to it either.
--
-- `matches_block_client_regraft` asks on every client INSERT of a scouting
-- row, and refuses any client UPDATE that changes `scouting`: what a match is
-- gets decided when it is created. `scouting` joins the trigger's column list
-- so an UPDATE that touches only that column still fires it.
--
-- Scouting film is of players who never agreed to anything, so every scouting
-- row is stamped `exclude_from_training`.
--
-- Nothing here is dropped: both trigger functions and the trigger itself are
-- `create or replace`, so owners and grants carry over. Each refusal sentence
-- sits on one line because `upload-eligibility.ts` repeats it word for word.

-- ── The rule ───────────────────────────────────────────────────────────────

-- Steps 1–3 below are `upload_eligibility_refusal()`'s, sentence for sentence.
-- They are repeated rather than called because the player refusal has to sit
-- between approval and the policy ladder: a player in an owner-only program
-- would otherwise be told the program "can open uploads to players", which
-- would not let them scout.
create or replace function public.scouting_upload_refusal(
  p_program_id uuid,
  p_uploader uuid
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_program record;
  v_member  record;
  v_name    text;
  v_policy  text;
  v_may     boolean;
begin
  if p_uploader is null then
    return 'Sign in to record a match.';
  end if;

  -- 1 · WORKSPACE, personal. Scouting has no personal form yet.
  if p_program_id is null then
    return 'Scouting is for team workspaces for now.';
  end if;

  -- 1 · WORKSPACE, team. Not a member = no workspace.
  select p.status, p.upload_policy, p.school_name
    into v_program
    from public.programs p
   where p.id = p_program_id;
  if not found then
    return 'You do not have access to the workspace this match belongs to.';
  end if;
  v_name := v_program.school_name;

  select pm.role
    into v_member
    from public.program_members pm
   where pm.program_id = p_program_id
     and pm.user_id = p_uploader;
  if not found then
    return 'You do not have access to the workspace this match belongs to.';
  end if;

  -- 2 · APPROVAL. Only `active` records.
  if v_program.status = 'claim_pending' then
    return 'Your team is awaiting approval. You can upload matches once your claim has been approved.';
  elsif v_program.status = 'suspended' then
    return v_name || ' is suspended, so matches can''t be recorded for it until that''s resolved.';
  elsif v_program.status <> 'active' then
    return v_name || ' isn''t an active program, so matches can''t be recorded for it.';
  end if;

  -- SCOUTING · a player never uploads scouting film. Not the policy ladder's
  -- call: `everyone` and a player's own "Can send video" switch are about
  -- their own matches.
  if v_member.role not in ('owner', 'coach', 'staff') then
    return 'Scouting film is uploaded by a team''s owner, coaches and staff, so it can''t be recorded from a player account.';
  end if;

  -- 3 · ROLE — the program's upload-policy ladder, staff rungs only.
  v_may := case v_program.upload_policy
    when 'owner'         then v_member.role = 'owner'
    when 'owner_coaches' then v_member.role in ('owner', 'coach')
    else                      true
  end;
  if not coalesce(v_may, false) then
    v_policy := case v_program.upload_policy
      when 'owner' then 'owner only'
      else              'owner and coaches'
    end;
    return v_name || ' limits uploads to ' || v_policy || ', so a match can''t be recorded from your account. The owner can widen it in Team settings.';
  end if;

  return null;
end;
$$;

comment on function public.scouting_upload_refusal(uuid, uuid) is
  'Why this uploader may not create a scouting match in this program, or NULL when they may. Steps 1–3 of upload_eligibility_refusal() (workspace, approval, upload-policy ladder) with two scouting rules: no personal scouting, and never the player role. Called by matches_block_client_regraft; mirrored in upload-eligibility.ts.';

-- Server-only, like `upload_eligibility_refusal()`: the trigger is the caller.
revoke all on function public.scouting_upload_refusal(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.scouting_upload_refusal(uuid, uuid)
  to service_role;

-- ── The trigger ────────────────────────────────────────────────────────────

-- The live body, with two additions, each marked `scouting`:
--   INSERT  a scouting row answers to `scouting_upload_refusal()`. It is a
--           superset of the upload check for a row with no athlete, so the
--           upload check is not asked a second time.
--   UPDATE  any change to `scouting` is refused.
-- The UPDATE branch's own upload check is left as it was. It differs from the
-- scouting rule only for a player, and a player cannot read a program's
-- scouting row (`can_read_match`), so cannot update one either.
create or replace function public.matches_block_client_regraft()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_is_client boolean := coalesce(
    current_setting('request.jwt.claims', true)::jsonb ->> 'role', ''
  ) in ('authenticated', 'anon');
  v_refusal text;
begin
  if not v_is_client then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.program_id is not null
       and new.program_id not in (select public.user_program_ids()) then
      raise exception 'a match can only be filed under a program you belong to'
        using errcode = '42501';
    end if;
    if new.event_entry_id is not null then
      if not public.can_manage_program_schedule(new.program_id) then
        raise exception 'only a program''s staff can attach a match to a scheduled line'
          using errcode = '42501';
      end if;
      if not exists (
        select 1 from public.program_event_entries e
         where e.id = new.event_entry_id
           and e.program_id is not distinct from new.program_id
      ) then
        raise exception 'that line belongs to a different program'
          using errcode = '42501';
      end if;
    end if;
    if new.program_id is not null
       and new.player1_id is not null
       and not exists (
         select 1 from public.program_players pp
          where pp.id = new.player1_id
            and pp.program_id = new.program_id
       )
       and not exists (
         select 1 from public.program_members pm
          where pm.user_id = new.player1_id
            and pm.program_id = new.program_id
       ) then
      raise exception
        'that player is not on this program''s roster, so the match cannot be filed under it'
        using errcode = '42501';
    end if;
    -- player2_id roster check (insert)
    if new.program_id is not null
       and new.player2_id is not null
       and not exists (
         select 1 from public.program_players pp
          where pp.id = new.player2_id
            and pp.program_id = new.program_id
       )
       and not exists (
         select 1 from public.program_members pm
          where pm.user_id = new.player2_id
            and pm.program_id = new.program_id
       ) then
      raise exception
        'that opponent is not on this program''s roster, so they cannot be seated in the match as a teammate'
        using errcode = '42501';
    end if;
    -- scouting (insert)
    if new.scouting then
      v_refusal := public.scouting_upload_refusal(
        new.program_id, (select auth.uid()));
      if v_refusal is not null then
        raise exception '%', v_refusal using errcode = '42501';
      end if;
    elsif public.match_is_upload_shaped(new.source_provider, new.analysis_method) then
      v_refusal := public.upload_eligibility_refusal(
        new.program_id, new.player1_id, new.created_by, (select auth.uid()));
      if v_refusal is not null then
        raise exception '%', v_refusal using errcode = '42501';
      end if;
    end if;
    return new;
  end if;
  -- scouting (update)
  if new.scouting is distinct from old.scouting then
    raise exception 'whether a match is scouting film is set when it is created'
      using errcode = '42501';
  end if;
  if new.program_id is distinct from old.program_id then
    raise exception
      'which program and line a match belongs to is set when it is created'
      using errcode = '42501';
  end if;
  if new.event_entry_id is distinct from old.event_entry_id then
    if old.event_entry_id is not null and new.event_entry_id is null then
      if not (
        (
          coalesce(current_setting('advantage.detach_event_id', true), '') <> ''
          and exists (
            select 1 from public.program_event_entries e
             where e.id = old.event_entry_id
               and e.event_id::text = current_setting('advantage.detach_event_id', true)
          )
        )
        or (
          coalesce(current_setting('advantage.detach_match_id', true), '') = old.id::text
          and old.program_id is not null
          and public.can_manage_program_schedule(old.program_id)
        )
      ) then
        raise exception
          'which program and line a match belongs to is set when it is created'
          using errcode = '42501';
      end if;
    elsif coalesce(current_setting('advantage.attach_match_id', true), '') <> old.id::text
       or old.event_entry_id is not null
       or new.event_entry_id is null
       or old.program_id is null
       or not public.can_manage_program_schedule(old.program_id)
       or not exists (
         select 1 from public.program_event_entries e
          where e.id = new.event_entry_id
            and e.program_id = old.program_id
       ) then
      raise exception
        'which program and line a match belongs to is set when it is created'
        using errcode = '42501';
    end if;
  end if;
  if new.round is distinct from old.round
     and old.event_entry_id is not null
     and new.event_entry_id is not null then
    if coalesce(current_setting('advantage.round_match_id', true), '') <> old.id::text
       or old.program_id is null
       or not public.can_manage_program_schedule(old.program_id) then
      raise exception
        'the round of a match on a scheduled line is changed from the Edit Match dialog'
        using errcode = '42501';
    end if;
  end if;
  if new.player1_id is distinct from old.player1_id
     and new.program_id is not null
     and new.player1_id is not null
     and not exists (
       select 1 from public.program_players pp
        where pp.id = new.player1_id
          and pp.program_id = new.program_id
     )
     and not exists (
       select 1 from public.program_members pm
        where pm.user_id = new.player1_id
          and pm.program_id = new.program_id
     ) then
    raise exception
      'a match can only be re-attributed to someone on the same program''s roster'
      using errcode = '42501';
  end if;
  -- player2_id roster check (update)
  if new.player2_id is distinct from old.player2_id
     and new.program_id is not null
     and new.player2_id is not null
     and not exists (
       select 1 from public.program_players pp
        where pp.id = new.player2_id
          and pp.program_id = new.program_id
     )
     and not exists (
       select 1 from public.program_members pm
        where pm.user_id = new.player2_id
          and pm.program_id = new.program_id
     ) then
    raise exception
      'the opponent seat of a program match can only be given to someone on the same program''s roster'
      using errcode = '42501';
  end if;
  if public.match_is_upload_shaped(new.source_provider, new.analysis_method)
     and not public.match_is_upload_shaped(old.source_provider, old.analysis_method) then
    v_refusal := public.upload_eligibility_refusal(
      new.program_id, new.player1_id, new.created_by, (select auth.uid()));
    if v_refusal is not null then
      raise exception '%', v_refusal using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

-- The live column list plus `scouting`. Replaced in place, not dropped.
create or replace trigger matches_block_client_regraft
  before insert or update of
    program_id, event_entry_id, player1_id, player2_id,
    source_provider, analysis_method, round, scouting
  on public.matches
  for each row execute function public.matches_block_client_regraft();

-- ── Training exclusion ─────────────────────────────────────────────────────

-- The live body plus the `new.scouting` arm. The trigger
-- (`matches_training_exclusion`, every INSERT and UPDATE) is unchanged, and
-- the flag stays one-way: once set, an UPDATE cannot clear it.
create or replace function public.stamp_match_training_exclusion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.exclude_from_training :=
    coalesce(new.exclude_from_training, false)
    or (tg_op = 'UPDATE' and old.exclude_from_training)
    or new.scouting
    or public.training_excluded_for(
      new.program_id, new.created_by, new.player1_id
    );
  return new;
end;
$$;
