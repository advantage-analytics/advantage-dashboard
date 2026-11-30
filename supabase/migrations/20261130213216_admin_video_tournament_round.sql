-- A console video upload keeps the tournament and round it was given.
--
-- The wizard asks for both, and neither was in the request, so every match the
-- console created was saved without them. The service sends `tournamentName`
-- and `round` only when they were answered; absent, the columns stay null as
-- before. Nothing else in the function changes; its grants stand.
create or replace function public.admin_submit_match_video(p_actor_id uuid, p_operation_id uuid, p_item_id uuid, p_program_id uuid, p_match_id uuid, p_fingerprint text, p_request jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  item public.admin_upload_submission_items;
  attempt public.admin_video_attempts;
  reservation public.admin_analysis_reservations;
  snapshot jsonb;
  target uuid;
  job uuid;
  player uuid := (p_request->>'playerId')::uuid;
  player_name text;
  v_personal uuid;
  v_billing text := p_request->>'billing';
  previous_actor text := current_setting('request.jwt.claim.sub',true);
begin
  if not exists(select 1 from public.users where id=p_actor_id and is_admin) then raise exception 'admin-required' using errcode='42501'; end if;
  if jsonb_typeof(p_request->'personalUserId')='string' then v_personal := (p_request->>'personalUserId')::uuid; end if;
  if (p_program_id is null) = (v_personal is null) then raise exception 'target-required' using errcode='22023'; end if;
  if v_personal is not null then
    if p_match_id is not null then raise exception 'personal-attachment-unsupported' using errcode='22023'; end if;
    if v_billing is null or v_billing not in ('free','player') then raise exception 'billing-invalid' using errcode='22023'; end if;
    if player is distinct from v_personal then raise exception 'athlete-ineligible' using errcode='22023'; end if;
    perform 1 from public.users where id=v_personal for share;
    if not found then raise exception 'player-not-found' using errcode='22023'; end if;
    -- The submission is created here, not by admin_begin_upload_item, because
    -- the target check needs the owner and billing in the same insert. Begin
    -- then finds it and checks actor, program (null = null) and kind.
    insert into public.admin_upload_submissions(operation_id, actor_user_id, program_id, kind, personal_user_id, billing)
      values (p_operation_id, p_actor_id, null, 'video', v_personal, v_billing)
      on conflict (operation_id) do nothing;
  elsif v_billing is not null or p_request ? 'personalUserId' then
    raise exception 'billing-invalid' using errcode='22023';
  end if;
  perform set_config('request.jwt.claim.sub',p_actor_id::text,true);
  item := public.admin_begin_upload_item(p_operation_id,p_item_id,p_program_id,
    case when p_match_id is null then 'video' else 'analysis_attachment' end,
    case when p_match_id is null then 'match' else 'analysis_attachment' end,
    case when p_match_id is null then p_request else jsonb_build_object('match_id',p_match_id,'fingerprint',p_fingerprint) end);
  if v_personal is not null then
    perform 1 from public.admin_upload_submissions s where s.operation_id=p_operation_id
      and s.personal_user_id=v_personal and s.billing=v_billing;
    if not found then raise exception 'Operation identity conflict' using errcode='22023'; end if;
  end if;
  select * into attempt from public.admin_video_attempts where operation_id=p_operation_id and item_id=p_item_id for update;
  if found then
    if attempt.request is distinct from p_request then raise exception 'video-identity-conflict' using errcode='22023'; end if;
    perform set_config('request.jwt.claim.sub',coalesce(previous_actor,''),true);
    return to_jsonb(attempt);
  end if;
  if item.status='succeeded' then raise exception 'item-already-used' using errcode='22023'; end if;
  if v_personal is null then
    perform 1 from public.programs where id=p_program_id and status<>'suspended' for share;
    if not found then raise exception 'program-inactive' using errcode='22023'; end if;
  end if;
  if jsonb_typeof(p_request->'initialTopPlayerIsPlayer1') is distinct from 'boolean'
    or jsonb_typeof(p_request->'adScoring') is distinct from 'boolean'
    or jsonb_typeof(p_request->'fixedCamera') is distinct from 'boolean'
    or jsonb_typeof(p_request->'startSeconds') is distinct from 'number'
    or jsonb_typeof(p_request->'endSeconds') is distinct from 'number'
    or (p_request->>'startSeconds')::numeric < 0
    or (p_request->>'endSeconds')::numeric <= (p_request->>'startSeconds')::numeric then
    raise exception 'invalid-video-input' using errcode='22023';
  end if;
  if p_match_id is not null then
    snapshot := admin_uploads_private.attachment_snapshot(p_program_id,p_match_id);
    select * into reservation from public.admin_analysis_reservations where match_id=p_match_id for update;
    if not found or reservation.operation_id is distinct from p_operation_id or reservation.item_id is distinct from p_item_id then raise exception 'attachment-not-prepared' using errcode='22023'; end if;
    if reservation.snapshot is distinct from snapshot or reservation.fingerprint is distinct from p_fingerprint then raise exception 'stale-target' using errcode='22023'; end if;
    if snapshot->'match'->>'match_type' is distinct from 'Singles' then raise exception 'singles-required' using errcode='22023'; end if;
    -- Existing scoring semantics are authoritative when recorded; orientation
    -- and camera answers live on the job, never overwrite the coach's match.
    if jsonb_typeof(snapshot->'match'->'format'->'ad_scoring')='boolean'
      and snapshot->'match'->'format'->'ad_scoring' is distinct from p_request->'adScoring' then raise exception 'scoring-mismatch' using errcode='22023'; end if;
    target := p_match_id;
    update public.matches set source_provider='splitstep',analysis_method='ai' where id=target;
  elsif v_personal is not null then
    -- The player's own match: theirs to see and edit, filed in no
    -- program. The administrator stays on the job and the submission.
    select coalesce(nullif(trim(coalesce(u.first_name,'')||' '||coalesce(u.last_name,'')),''),split_part(coalesce(u.email,''),'@',1))
      into player_name from public.users u where u.id=v_personal;
    if coalesce(player_name,'')='' then raise exception 'athlete-ineligible' using errcode='22023'; end if;
    insert into public.matches(created_by,program_id,player1_id,player1_name,player2_name,score,result,date,match_type,court_type,format,source_provider,analysis_method,private,tournament_name,round)
      values(v_personal,null,v_personal,player_name,p_request->>'opponentName',p_request->'score','Final Score',(p_request->>'date')::timestamptz,'Singles',p_request->>'courtType',
        jsonb_build_object('ad_scoring',p_request->'adScoring','best_of',p_request->'bestOf'),'splitstep','ai',false,p_request->>'tournamentName',p_request->>'round') returning id into target;
  else
    select trim(first_name||' '||last_name) into player_name from public.program_players pp
      where pp.program_id=p_program_id and pp.id=player and pp.archived_at is null and pp.merged_into_id is null
      and (pp.claimed_by_user_id=p_actor_id or not exists(select 1 from public.program_members pm where pm.program_id=p_program_id and pm.user_id=pp.claimed_by_user_id and pm.role<>'player')) for share;
    if player_name is null and not exists(select 1 from public.program_players where program_id=p_program_id and claimed_by_user_id=player and merged_into_id is null) then
      select trim(coalesce(u.first_name,'')||' '||coalesce(u.last_name,'')) into player_name from public.users u join public.program_members pm on pm.user_id=u.id
        where u.id=player and pm.program_id=p_program_id and pm.role='player' for share of u,pm;
    end if;
    if player_name is null then raise exception 'athlete-ineligible' using errcode='22023'; end if;
    insert into public.matches(created_by,program_id,player1_id,player1_name,player2_name,score,result,date,match_type,court_type,format,source_provider,analysis_method,private,tournament_name,round)
      values(p_actor_id,p_program_id,player,player_name,p_request->>'opponentName',p_request->'score','Final Score',(p_request->>'date')::timestamptz,'Singles',p_request->>'courtType',
        jsonb_build_object('ad_scoring',p_request->'adScoring','best_of',p_request->'bestOf'),'splitstep','ai',false,p_request->>'tournamentName',p_request->>'round') returning id into target;
  end if;
  insert into public.processing_jobs(match_id,created_by,provider,status,start_time_seconds,end_time_seconds,billable_seconds,initial_top_player_is_player1,ad_scoring,fixed_camera)
    values(target,p_actor_id,'splitstep','uploading',(p_request->>'startSeconds')::numeric,(p_request->>'endSeconds')::numeric,
      ceil((p_request->>'endSeconds')::numeric-(p_request->>'startSeconds')::numeric),(p_request->>'initialTopPlayerIsPlayer1')::boolean,(p_request->>'adScoring')::boolean,(p_request->>'fixedCamera')::boolean) returning id into job;
  insert into public.admin_video_attempts values(p_operation_id,p_item_id,target,job,p_request) returning * into attempt;
  -- Reuse the stricter live roster check for both new and attached matches.
  perform public.admin_video_access(p_actor_id,target,job,'read');
  perform admin_uploads_private.finish_item(p_operation_id,p_item_id,jsonb_build_object('matchId',target,'jobId',job,'state','uploading'),target,null,job);
  perform set_config('request.jwt.claim.sub',coalesce(previous_actor,''),true);
  return to_jsonb(attempt);
end;
$function$;
