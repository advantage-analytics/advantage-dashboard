-- T10: a roster email that is somebody's login address on this program is
-- refused on BOTH roads onto `program_players.email`, in the database, so a
-- direct RPC call from a staff session cannot skip it.
--
-- `program_players_email_key` only covers live roster rows. An address that
-- lives in `users.email` (a coach's or another athlete's login) and on no live
-- roster row passed it and saved silently through `update_program_player`.
-- `add_program_player` already refused it, with a sentence that did not say
-- what to do; both now say the same thing.
--
-- The sentence names nobody: the coach typed the address, and saying whose
-- login it is would tell them something the roster may not show.
--
-- Bodies copied from the live definitions (2026-12-04), with their inline
-- comments trimmed; only the blocks marked CHANGED / ADDED behave differently.

create or replace function public.add_program_player(p_program_id uuid, p_first_name text, p_last_name text, p_class_year text default null::text, p_lineup_spot integer default null::integer, p_email text default null::text, p_hand text default null::text, p_backhand text default null::text)
 returns uuid
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_uid    uuid := (select auth.uid());
  v_staff  boolean;
  v_first  text := btrim(coalesce(p_first_name, ''));
  v_last   text := btrim(coalesce(p_last_name, ''));
  v_email  text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_clash  text;
  v_id     uuid;
  v_seats  integer;
  v_used   integer;
  v_pending integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  v_staff := public.is_program_staff(p_program_id);
  if not (v_staff or public.is_admin()) then
    raise exception 'not authorized to add players to this program'
      using errcode = '42501';
  end if;

  if v_first = '' or v_last = '' then
    raise exception 'a player needs a first and last name' using errcode = '22023';
  end if;

  if v_email is not null and v_email not like '%_@_%.__%' then
    raise exception 'that does not look like an email address' using errcode = '22023';
  end if;

  if p_lineup_spot is not null and p_lineup_spot < 1 then
    raise exception 'a lineup spot starts at 1' using errcode = '22023';
  end if;

  if p_hand is not null and p_hand not in ('right', 'left') then
    raise exception 'hand is right or left' using errcode = '22023';
  end if;

  if p_backhand is not null and p_backhand not in ('one-handed', 'two-handed') then
    raise exception 'backhand is one-handed or two-handed' using errcode = '22023';
  end if;

  if v_email is not null then
    -- CHANGED (T10): the sentence, shared with update_program_player.
    if exists (
      select 1
        from public.program_members pm
        join public.users u on u.id = pm.user_id
       where pm.program_id = p_program_id
         and lower(u.email) = v_email
    ) then
      raise exception 'That email is the sign-in address of someone else on this team. Use this player''s own address, or leave it blank.'
        using errcode = '23505';
    end if;

    select btrim(pp.first_name || ' ' || pp.last_name) into v_clash
      from public.program_players pp
     where pp.program_id = p_program_id
       and lower(pp.email) = v_email
       and pp.merged_into_id is null
       and pp.archived_at is null;

    if v_clash is not null then
      raise exception '% is already on this roster with that email', v_clash
        using errcode = '23505';
    end if;
  end if;

  select p.seats into v_seats
    from public.programs p where p.id = p_program_id for update;
  select c.used, c.pending into v_used, v_pending
    from public.program_seat_counts(p_program_id) c;

  if v_used + v_pending + 1 > coalesce(v_seats, 0) then
    raise exception
      'all % seats are taken — archive a player or revoke an open invitation to free one',
      coalesce(v_seats, 0)
      using errcode = '54000';
  end if;

  insert into public.program_players
    (program_id, first_name, last_name, class_year, lineup_spot, email, hand, backhand, created_by)
  values
    (p_program_id, v_first, v_last, nullif(btrim(coalesce(p_class_year, '')), ''),
     p_lineup_spot, v_email, p_hand, p_backhand, v_uid)
  returning id into v_id;

  insert into public.program_audit_log (program_id, actor_user_id, action, subject_id, details)
  values (p_program_id, v_uid, 'player.added', v_id,
          jsonb_build_object('name', v_first || ' ' || v_last, 'email', v_email,
                             'by_admin', not v_staff));

  return v_id;
end;
$function$;

create or replace function public.update_program_player(p_player_id uuid, p_first_name text, p_last_name text, p_class_year text default null::text, p_lineup_spot integer default null::integer, p_email text default null::text)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_uid     uuid := (select auth.uid());
  v_program uuid;
  v_claimed uuid;
  v_first   text := btrim(coalesce(p_first_name, ''));
  v_last    text := btrim(coalesce(p_last_name, ''));
  v_email   text := nullif(lower(btrim(coalesce(p_email, ''))), '');
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select program_id, claimed_by_user_id into v_program, v_claimed
    from public.program_players
   where id = p_player_id
     and merged_into_id is null
     and archived_at is null;

  if v_program is null then
    return;
  end if;

  if not public.is_program_staff(v_program) then
    raise exception 'not authorized to edit this roster' using errcode = '42501';
  end if;

  if v_first = '' or v_last = '' then
    raise exception 'a player needs a first and last name' using errcode = '22023';
  end if;

  if v_email is not null and v_email not like '%_@_%.__%' then
    raise exception 'that does not look like an email address' using errcode = '22023';
  end if;

  -- ADDED (T10): somebody ELSE's login on this program. The row's own claimed
  -- account is exempt: a claimed player's own address is theirs to keep.
  if v_email is not null and exists (
    select 1
      from public.program_members pm
      join public.users u on u.id = pm.user_id
     where pm.program_id = v_program
       and lower(u.email) = v_email
       and u.id is distinct from v_claimed
  ) then
    raise exception 'That email is the sign-in address of someone else on this team. Use this player''s own address, or leave it blank.'
      using errcode = '23505';
  end if;

  update public.program_players
     set first_name  = v_first,
         last_name   = v_last,
         class_year  = nullif(btrim(coalesce(p_class_year, '')), ''),
         lineup_spot = p_lineup_spot,
         email       = v_email,
         updated_at  = now()
   where id = p_player_id;

  insert into public.program_audit_log (program_id, actor_user_id, action, subject_id, details)
  values (v_program, v_uid, 'player.updated', p_player_id,
          jsonb_build_object('name', v_first || ' ' || v_last));
end;
$function$;
