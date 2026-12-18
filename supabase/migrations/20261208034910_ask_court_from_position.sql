-- ask.points.court and ask.point_plays.court: from where the server stood,
-- with court_source saying what decided it and a check for the points whose
-- position contradicts their score.
--
-- The rule is ask_private.point_courts() (20261208034833, which says why).
-- This migration puts it to work:
--
--   1. public.ask_point_facts gains court_source ('contact' | 'landing' |
--      'score') and court_mismatch.
--   2. rebuild_ask_point_facts() takes all three from point_courts() instead
--      of restating the score rule. It already recomputes whole matches, as
--      the fallback and the mirrored-frame guard need.
--   3. Every match is rebuilt: the backfill. Nothing else is stored from the
--      court (match_stats has no per-court column), so this is all of it.
--   4. ask.points reads court and court_source from the facts row of the
--      point, so the two views can no longer disagree. Its own score rule
--      stays as the fallback for a point with no facts row (none today: the
--      triggers keep one per counted point).
--   5. ask.point_plays gains court_source.
--   6. ask_private.court_mismatches lists the flagged points for audit.
--
-- The three definitions are patched in place, as 20261128032804 did: the
-- live database is ahead of this folder, and each patch refuses to run on a
-- definition that has moved.
--
-- Out of scope and untouched: serve_zone, direction and every other column.
--
-- Applied to the live database on 2026-12-07 as version 20261208034910
-- (`ask_court_from_position`) through the Supabase MCP. VERIFIED there: of
-- 13,466 points in 124 matches, 9,952 read from the contact, 386 from the
-- bounce and 3,128 from the score; 532 points in 84 matches changed court,
-- 172 of them at 40-40; 271 are flagged in ask_private.court_mismatches; and
-- the eight points the fix was reported on (599b8159 points 13, 58, 70 and
-- 95; 8f3a7d2b point 97; a58b53d7 points 68 and 108; 7f0569b1 point 6) all
-- read Ad from the contact. Seven seeded SwingVision matches keep the score.

-- ── 1. The two new facts ────────────────────────────────────────────────────

alter table public.ask_point_facts
  add column if not exists court_source text not null default 'score'
    check (court_source in ('contact', 'landing', 'score')),
  add column if not exists court_mismatch boolean not null default false;

comment on column public.ask_point_facts.court is
  'The service court the point was served from, Deuce or Ad: ask_private.point_courts().';
comment on column public.ask_point_facts.court_source is
  'What decided court: contact (where the server struck the serve), landing (where it bounced) or score (the point score, or the point''s place in its game).';
comment on column public.ask_point_facts.court_mismatch is
  'True when the serve''s position decided the court and a readable score that is not 40-40 says the other court: a missing or repeated point, or a wrong score. Listed by ask_private.court_mismatches.';

-- ── 2. rebuild_ask_point_facts(): the court from point_courts() ─────────────

do $$
declare
  def text := pg_get_functiondef('public.rebuild_ask_point_facts(uuid[])'::regprocedure);
  columns constant text :=
    $re$server_is_player1, won_by_player1, court, rally_length, rally_band,$re$;
  score_rule constant text :=
    $re$case\s+when p\.has_point_score and p\.rung_a is not null and p\.rung_b is not null\s+then case when \(p\.rung_a \+ p\.rung_b\) % 2 = 0 then 'Deuce' else 'Ad' end\s+else case when p\.index_in_game % 2 = 0 then 'Deuce' else 'Ad' end\s+end as court,$re$;
  per_point constant text :=
    $re$left join per_point pp on pp\.point_id = p\.point_id$re$;
  on_conflict constant text := $re$court\s+= excluded\.court,$re$;
begin
  if regexp_count(def, columns) <> 1 then
    raise exception 'rebuild_ask_point_facts: expected the insert column list once';
  end if;
  if regexp_count(def, score_rule) <> 1 then
    raise exception 'rebuild_ask_point_facts: expected the score rule once';
  end if;
  if regexp_count(def, per_point) <> 1 then
    raise exception 'rebuild_ask_point_facts: expected the per_point join once';
  end if;
  if regexp_count(def, on_conflict) <> 1 then
    raise exception 'rebuild_ask_point_facts: expected the court upsert once';
  end if;
  def := regexp_replace(
    def,
    columns,
    'server_is_player1, won_by_player1, court, court_source, court_mismatch, rally_length, rally_band,'
  );
  def := regexp_replace(
    def,
    score_rule,
    $rep$-- Where the server stood, then the score: ask_private.point_courts().
         pc.court,
         pc.court_source,
         pc.court_mismatch,$rep$
  );
  def := regexp_replace(
    def,
    per_point,
    $rep$left join per_point pp on pp.point_id = p.point_id
    join ask_private.point_courts(match_ids) pc on pc.point_id = p.point_id$rep$
  );
  def := regexp_replace(
    def,
    on_conflict,
    $rep$court              = excluded.court,
    court_source       = excluded.court_source,
    court_mismatch     = excluded.court_mismatch,$rep$
  );
  execute def;
end
$$;

-- ── 3. Backfill every match ─────────────────────────────────────────────────

do $$
declare
  written integer;
begin
  written := public.rebuild_ask_point_facts(array(select id from public.matches));
  raise notice 'ask_point_facts: % rows rebuilt', written;
end
$$;

-- ── 4. ask.points: court from the facts, court_source appended ──────────────

do $$
declare
  def text := pg_get_viewdef('ask.points'::regclass, true);
  score_rule constant text :=
    $re$(CASE\s+WHEN p\.has_point_score AND p\.rung_a IS NOT NULL AND p\.rung_b IS NOT NULL THEN\s+CASE\s+WHEN \(\(p\.rung_a \+ p\.rung_b\) % 2\) = 0 THEN 'Deuce'::text\s+ELSE 'Ad'::text\s+END\s+ELSE\s+CASE\s+WHEN \(p\.index_in_game % 2::bigint\) = 0 THEN 'Deuce'::text\s+ELSE 'Ad'::text\s+END\s+END) AS court,$re$;
  tail constant text :=
    $re$END AS set_score\s+FROM scored p\s+JOIN mine ON mine\.match_id = p\.match_id$re$;
begin
  if regexp_count(def, score_rule) <> 1 then
    raise exception 'ask.points: expected the score rule once';
  end if;
  if regexp_count(def, tail) <> 1 then
    raise exception 'ask.points: expected the last column and the join once';
  end if;
  def := regexp_replace(def, score_rule, $rep$COALESCE(f.court, \1) AS court,$rep$);
  def := regexp_replace(
    def,
    tail,
    $rep$END AS set_score,
    COALESCE(f.court_source, 'score'::text) AS court_source
   FROM scored p
     JOIN mine ON mine.match_id = p.match_id
     LEFT JOIN public.ask_point_facts f ON f.point_id = p.id$rep$
  );
  -- CREATE OR REPLACE keeps the view's grants (ask_reader: SELECT).
  execute 'create or replace view ask.points as ' || rtrim(def, '; ' || chr(10));
end
$$;

comment on column ask.points.court is
  'The service court the point was served from: Deuce or Ad — the Video filter''s Side. Read from where the server stood, so a no-ad deciding point at 40-40, which the returner places, is the court it was really played in; from the point score only when the serve has no position.';
comment on column ask.points.court_source is
  'What decided court: contact (where the server struck the serve), landing (where the serve bounced, when the contact is missing or on the centre mark) or score (the point score''s parity, or the point''s place in its game, when the serve has no position). For auditing court; never needed to count by it.';

-- ── 5. ask.point_plays: court_source appended ───────────────────────────────

do $$
declare
  def text := pg_get_viewdef('ask.point_plays'::regclass, true);
  tail constant text := $re$f\.last_shot_number\s+FROM ask_point_facts f\s+JOIN mine$re$;
begin
  if regexp_count(def, tail) <> 1 then
    raise exception 'ask.point_plays: expected the last column once';
  end if;
  execute 'create or replace view ask.point_plays as '
    || rtrim(
      regexp_replace(
        def,
        tail,
        $rep$f.last_shot_number,
    f.court_source
   FROM public.ask_point_facts f
     JOIN mine$rep$
      ),
      '; ' || chr(10)
    );
end
$$;

comment on column ask.point_plays.court_source is
  'What decided court: contact, landing or score, the same as ask.points.court_source.';

-- ── 6. The data-quality check ───────────────────────────────────────────────
--
-- Every point whose serve was struck from one court while a readable score
-- that is not 40-40 names the other. Only the no-ad deciding point is the
-- returner's to place, so each row is a missing point, a repeated one or a
-- wrong score. In ask_private, which the API does not expose: read it as the
-- database owner (the SQL editor, the Supabase MCP).

create or replace view ask_private.court_mismatches as
  select f.match_id,
         f.set_number,
         f.game_number,
         f.point_number,
         p.point_score,
         p.game_score,
         f.court,
         f.court_source,
         case f.court when 'Deuce' then 'Ad' else 'Deuce' end as score_court,
         f.point_id
    from public.ask_point_facts f
    join public.points p on p.id = f.point_id
   where f.court_mismatch;

comment on view ask_private.court_mismatches is
  'Points whose serve position contradicts a readable point score that is not 40-40 (ask_point_facts.court_mismatch): a missing or repeated point, or a wrong score. point_score is server-first, before the point.';

revoke all on ask_private.court_mismatches from public, anon, authenticated;
