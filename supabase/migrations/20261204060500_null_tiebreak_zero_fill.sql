-- T30: clear the tiebreak zero-fill in `matches.score`.
--
-- SwingVision exports 0/0 in its tiebreak columns for every set without a
-- tiebreak, and the wizard stored them. On 2026-12-04: 85 sets across 45
-- matches carried 0/0 on a set no tiebreak can decide (6-3, 7-5, …), and 2
-- more carried 0/0 on a 7-6 set (no played tiebreak ends nil-all). The
-- writers stop doing this in the same change (`storableTiebreaks`); this
-- nulls what is already stored. Readers already ignored these values
-- (`tiebreakOf`'s shape guard), so nothing on screen changes.
--
-- No trigger on `matches` recomputes anything from `score` (checked
-- 2026-12-04: only guard triggers fire on UPDATE). `guard_schedule_match`
-- fires on `score` and refuses a row whose schedule line carries a saved
-- outcome or legacy forfeit; that would abort the whole migration, which
-- fails safe. Dry-run it in a rolled-back transaction before applying.
--
-- Touches only array slots holding a JSON number 0 in BOTH tiebreak arrays,
-- or slots on a set whose margin is not 1. Every other value is left as is.

with sets as (
  select m.id,
         i,
         (m.score->'player1'->>i)::numeric as g1,
         (m.score->'player2'->>i)::numeric as g2,
         m.score->'player1_tiebreaks'->i   as t1,
         m.score->'player2_tiebreaks'->i   as t2
    from public.matches m,
         generate_series(0, jsonb_array_length(m.score->'player1') - 1) as i
   where jsonb_typeof(m.score->'player1') = 'array'
     and jsonb_typeof(m.score->'player1_tiebreaks') = 'array'
     and jsonb_typeof(m.score->'player2_tiebreaks') = 'array'
     -- Rebuilt arrays have player1's length, so touch only rows whose arrays
     -- already do: nothing is padded or truncated.
     and jsonb_array_length(m.score->'player1_tiebreaks') = jsonb_array_length(m.score->'player1')
     and jsonb_array_length(m.score->'player2_tiebreaks') = jsonb_array_length(m.score->'player1')
     and jsonb_array_length(m.score->'player2') = jsonb_array_length(m.score->'player1')
),
fixed as (
  select id,
         jsonb_agg(case when clear then 'null'::jsonb else coalesce(t1, 'null'::jsonb) end order by i) as tb1,
         jsonb_agg(case when clear then 'null'::jsonb else coalesce(t2, 'null'::jsonb) end order by i) as tb2,
         bool_or(clear) as any_clear
    from (
      select s.*,
             (    (t1 = '0'::jsonb and t2 = '0'::jsonb)
              or (abs(g1 - g2) <> 1
                  and (coalesce(t1, 'null'::jsonb) <> 'null'::jsonb
                       or coalesce(t2, 'null'::jsonb) <> 'null'::jsonb)
                  and coalesce(t1, '0'::jsonb) = '0'::jsonb
                  and coalesce(t2, '0'::jsonb) = '0'::jsonb)
             ) as clear
        from sets s
    ) x
   group by id
)
update public.matches m
   set score = jsonb_set(jsonb_set(m.score, '{player1_tiebreaks}', f.tb1),
                         '{player2_tiebreaks}', f.tb2)
  from fixed f
 where f.id = m.id
   and f.any_clear;
