-- The label console's whole-match player switch, and the corrections made on
-- its "Entered at upload" card.
--
-- `players_switched`: who started on the far side was answered the wrong way
-- round at upload, so every p1 in the session's rows is the other player. The
-- switch flips the rows themselves; the flag says the rows no longer read the
-- way the job's `initial_top_player_is_player1` does, so the marks (built from
-- the vendor's file) and a later resend of the video are turned to match.
--
-- `upload_edits`: corrections to what was entered that the labels, or the next
-- analysis, use in its place. What was sent to the vendor is never rewritten.

alter table public.label_sessions
  add column players_switched boolean not null default false,
  add column players_switched_by text,
  add column upload_edits jsonb,
  add constraint label_sessions_players_switched_by_check
    check (players_switched_by is null
           or players_switched_by in ('admin', 'labeller')),
  add constraint label_sessions_upload_edits_check
    check (upload_edits is null or jsonb_typeof(upload_edits) = 'object');

-- One seat flipped: p1 ↔ p2, null stays null.
create function public.label_other_side(p_side text)
returns text
language sql
immutable
set search_path to ''
as $function$
  select case p_side when 'p1' then 'p2' when 'p2' then 'p1' else p_side end
$function$;

-- The named keys of a jsonb seed, each flipped. A key the seed does not carry
-- is not added to it.
create function public.label_flip_seed(p_seed jsonb, p_keys text[])
returns jsonb
language sql
immutable
set search_path to ''
as $function$
  select case
    when p_seed is null then null
    else p_seed || coalesce((
      select jsonb_object_agg(k, public.label_other_side(p_seed ->> k))
        from unnest(p_keys) k
       where p_seed ? k
         and jsonb_typeof(p_seed -> k) = 'string'
    ), '{}'::jsonb)
  end
$function$;

-- `[a, b]` as `[b, a]`; anything else as it was.
create function public.label_flip_pair(p_pair jsonb)
returns jsonb
language sql
immutable
set search_path to ''
as $function$
  select case
    when jsonb_typeof(p_pair) = 'array' and jsonb_array_length(p_pair) = 2
      then jsonb_build_array(p_pair -> 1, p_pair -> 0)
    else p_pair
  end
$function$;

-- Switch the two players in every row of a session, in one transaction:
-- tombstones and ghosts included, and the frozen seeds with the values, so an
-- untouched row stays untouched, an edited one stays edited and Reset puts
-- back the vendor's answer for the right player.
--
-- `p_to` is the state asked for, not "flip": a second console, or a click sent
-- twice, finds the session already there and changes nothing.
--
-- Refused while an edit is still landing (the journal's last ten seconds): a
-- save already on its way in carries the players the old way round, and
-- nothing in it says so. Refused too once practice copies were made from the
-- session, since they are graded against its rows as they stand.
--
-- The undo and redo journals hold rows from before the switch; rewinding one
-- of them afterwards would put a single row's old player back, so they are
-- emptied. The switch is its own undo.
create function public.switch_label_session_players(
  p_session_id uuid,
  p_to boolean,
  p_by text
)
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_now boolean;
begin
  if p_to is null then
    raise exception 'A state to switch to is required.' using errcode = '22023';
  end if;
  -- Locked, and only while open: the same gate the undo takes.
  select s.players_switched
    into v_now
    from public.label_sessions s
   where s.id = p_session_id
     and s.status = 'labelling'
     and s.kind = 'analyst'
     for update;
  if not found then
    raise exception 'This session is not open for labelling.'
      using errcode = 'P0001';
  end if;
  if v_now = p_to then
    return false;
  end if;

  if exists (
    select 1
      from public.label_row_history h
     where h.session_id = p_session_id
       and h.created_at > now() - interval '10 seconds'
  ) then
    raise exception 'An edit was just saved here. Wait a few seconds, then switch.'
      using errcode = 'P0001';
  end if;
  if exists (
    select 1
      from public.label_sessions c
     where c.practice_source_session_id = p_session_id
  ) then
    raise exception 'Practice copies were made from these labels, so the players can''t be switched.'
      using errcode = 'P0001';
  end if;

  perform set_config('app.label_undo', 'on', true);

  update public.label_points p
     set server = public.label_other_side(p.server),
         winner = public.label_other_side(p.winner),
         ended_by = public.label_other_side(p.ended_by),
         seed = public.label_flip_seed(
           p.seed, array['server', 'winner', 'ended_by'])
   where p.session_id = p_session_id;

  update public.label_shots s
     set hitter = public.label_other_side(s.hitter),
         seed = public.label_flip_seed(s.seed, array['hitter'])
   where s.session_id = p_session_id;

  update public.label_sessions s
     set players_switched = p_to,
         players_switched_by = case when p_to then p_by end,
         first_server = public.label_other_side(s.first_server),
         final_score = case
           when jsonb_typeof(s.final_score) = 'array' then coalesce((
             select jsonb_agg(public.label_flip_pair(e.value) order by e.n)
               from jsonb_array_elements(s.final_score)
                 with ordinality as e(value, n)
           ), s.final_score)
           else s.final_score
         end,
         start_score = case
           when jsonb_typeof(s.start_score) = 'object' then s.start_score
             || jsonb_build_object(
               'sets', public.label_flip_pair(s.start_score -> 'sets'),
               'games', public.label_flip_pair(s.start_score -> 'games'),
               'points', public.label_flip_pair(s.start_score -> 'points'),
               'server', public.label_other_side(s.start_score ->> 'server'))
           else s.start_score
         end
   where s.id = p_session_id;

  delete from public.label_row_history where session_id = p_session_id;
  delete from public.label_redo_history where session_id = p_session_id;

  perform set_config('app.label_undo', '', true);
  return true;
end;
$function$;

-- Service role only: the server action checks who is asking.
revoke all on function public.label_other_side(text)
  from public, anon, authenticated;
revoke all on function public.label_flip_seed(jsonb, text[])
  from public, anon, authenticated;
revoke all on function public.label_flip_pair(jsonb)
  from public, anon, authenticated;
revoke all on function public.switch_label_session_players(uuid, boolean, text)
  from public, anon, authenticated;
grant execute on function
  public.switch_label_session_players(uuid, boolean, text) to service_role;
