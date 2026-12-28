-- The cross-team results pool leaves out a match held from players.
--
-- `public.pooled_results(uuid[])` (20260822150700) is SECURITY DEFINER and
-- reads `matches` past row security, so the hold that 20261217120000 put in
-- the read rule never reached it: any signed-in user holding a held match's
-- event-entry id still got its date, round, score and source. A held match is
-- kept to its team's coaches and staff, who read it through the read rule
-- anyway, so the pool leaves it out for everyone.
--
-- The body is the live one with one conjunct added; signature, return type,
-- `stable`, `security definer` and `search_path` are unchanged, so the owner
-- and grants carry over (restated below as they stand live: authenticated and
-- service_role, never anon).
--
-- Not additive: it narrows what the function returns. Rollback: the same
-- statement without the `not exists` conjunct.

create or replace function public.pooled_results(p_entry_ids uuid[])
returns table(
  event_entry_id uuid,
  match_date timestamp with time zone,
  round text,
  score jsonb,
  source_provider text
)
language sql
stable
security definer
set search_path = ''
as $$
  select m.event_entry_id, m.date, m.round, m.score, m.source_provider
    from public.matches m
    join public.program_event_entries en on en.id = m.event_entry_id
    join public.programs p on p.id = en.program_id
   where m.event_entry_id = any(p_entry_ids)
     and m.event_entry_id is not null
     and coalesce(m.private, false) = false
     and p.roster_public
     -- A match held from players is not in the pool.
     and not exists (
       select 1
         from public.match_player_settings s
        where s.match_id = m.id
          and s.held_from_players
     );
$$;

revoke all on function public.pooled_results(uuid[]) from public, anon;
grant execute on function public.pooled_results(uuid[])
  to authenticated, service_role;
