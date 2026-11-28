import { expect, test } from "@playwright/test";

import {
  ASK_PLAYER_NAME_REQUIRED_REASON,
  ASK_SIDE_REQUIRED_REASON,
  ASK_SQL_FUNCTION_ALLOWLIST,
  ASK_VIEWS,
  checkAskSql,
} from "@/lib/services/ask/sql-guard";

/**
 * Pure-logic spec for T6: the static guard the Ask route runs over the two
 * model-written SQL strings before `ask_run_query` sees them (design
 * "Route → Check step", plan step 4). No database, no network — every case is
 * a string pair in and a verdict out.
 */

/** A `scope_sql` every `sql` case below is checked against. */
const SCOPE =
  "select match_id from ask.matches where played_on >= '2026-01-01'";

function check(sql: string, scopeSql = SCOPE) {
  return checkAskSql({ scopeSql, sql });
}

function expectRefused(result: ReturnType<typeof checkAskSql>, reason: RegExp) {
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.reason).toMatch(reason);
}

test.describe("checkAskSql — accepts", () => {
  test("a plain aggregate over ask.match_stats joined to scope", () => {
    expect(
      check(
        `select count(*) as matches, round(avg(s.first_serve_pct), 1) as first_serve_pct
         from ask.match_stats s
         join scope on scope.match_id = s.match_id
         where s.side = 'me'`,
      ),
    ).toEqual({ ok: true });
  });

  test("a non-modifying CTE, a window function, count filter, date_trunc, round and coalesce", () => {
    expect(
      check(
        `with mine as (
           select match_id, first_serve_pct, second_serve_won_pct
           from ask.match_stats
           where side = 'me'
         )
         select date_trunc('month', m.played_on) as month,
                round(avg(mine.first_serve_pct), 1) as first_serve_pct,
                count(*) filter (where m.i_won) as wins,
                coalesce(sum(m.duration_seconds), 0) as seconds,
                row_number() over (partition by m.opponent_name order by m.played_on desc) as nth_vs_opponent
         from ask.matches m
         join scope on scope.match_id = m.match_id
         join mine on mine.match_id = m.match_id
         group by 1, m.opponent_name, m.played_on, mine.first_serve_pct
         order by 1 desc`,
      ),
    ).toEqual({ ok: true });
  });

  test("a scope_sql selecting match_id from ask.matches with a date range and opponent filter", () => {
    expect(
      check(
        "select count(*) from scope",
        `select match_id
         from ask.matches
         where played_on >= '2026-03-01'
           and played_on < '2026-06-01'
           and opponent_name ilike '%smith%'`,
      ),
    ).toEqual({ ok: true });
  });

  test("current_date arithmetic, a subquery, a union and unqualified view names", () => {
    expect(
      check(
        `select p.set_number, count(*) as points
         from ask.points p
         where p.match_id in (select match_id from scope)
         group by p.set_number
         union all
         select 0, count(*) from shots where match_id in (select match_id from scope)`,
        "select match_id from matches where played_on >= current_date - interval '90 days'",
      ),
    ).toEqual({ ok: true });
  });

  test("exists against another view, extract and a cast", () => {
    expect(
      check(
        `select extract(year from m.played_on)::int as year, m.played_on::text as day
         from ask.matches m
         join scope on scope.match_id = m.match_id
         where exists (select 1 from ask.points p where p.match_id = m.match_id and p.is_break_point)`,
      ),
    ).toEqual({ ok: true });
  });
});

test.describe("checkAskSql — side on ask.match_stats", () => {
  test("sql that sums ask.match_stats without ever naming side is refused, with the reason the planner can act on", () => {
    const result = check(
      `select sum(s.break_points_saved) as saved, sum(s.break_points_faced) as faced
       from ask.match_stats s join scope on scope.match_id = s.match_id`,
    );
    expectRefused(result, /reads ask\.match_stats but never mentions side/);
    if (!result.ok) expect(result.reason).toBe(ASK_SIDE_REQUIRED_REASON);
  });

  test("a side filter, a case-when on side, or side in a CTE all satisfy it", () => {
    for (const sql of [
      `select sum(s.aces) as aces from ask.match_stats s join scope on scope.match_id = s.match_id where s.side = 'opponent'`,
      `select sum(case when s.side = 'me' then s.winners else 0 end) as me_winners, sum(case when s.side = 'opponent' then s.winners else 0 end) as opp_winners from ask.match_stats s where s.match_id in (select match_id from scope)`,
      `with mine as (select match_id, aces from ask.match_stats where side = 'me') select sum(mine.aces) as aces from mine join scope on scope.match_id = mine.match_id`,
      `select sum(aces) as aces from match_stats where SIDE = 'me' and match_id in (select match_id from scope)`,
    ]) {
      expect(check(sql), sql).toEqual({ ok: true });
    }
  });

  test("sql over the other views needs no side, and scope_sql reading ask.match_stats without it is fine", () => {
    expect(
      check(
        "select count(*) as points from ask.points p join scope on scope.match_id = p.match_id",
      ),
    ).toEqual({ ok: true });
    expect(
      check(
        "select count(*) as n from scope",
        "select match_id from ask.match_stats where aces > 5",
      ),
    ).toEqual({ ok: true });
  });
});

test.describe("checkAskSql — player_name on ask.scouting_stats", () => {
  test("ask.scouting_stats is readable, and has no side: a sum over it must name player_name instead", () => {
    const result = check(
      `select sum(s.aces) as aces
       from ask.scouting_stats s join scope on scope.match_id = s.match_id`,
    );
    expectRefused(
      result,
      /reads ask\.scouting_stats but never mentions player_name/,
    );
    if (!result.ok) {
      expect(result.reason).toBe(ASK_PLAYER_NAME_REQUIRED_REASON);
      // Never the side rule: the view has no side to name.
      expect(result.reason).not.toBe(ASK_SIDE_REQUIRED_REASON);
    }
    for (const sql of [
      `select s.player_name, sum(s.aces) as aces from ask.scouting_stats s join scope on scope.match_id = s.match_id group by s.player_name`,
      `select sum(aces) as aces from scouting_stats where player_name ilike '%orti%' and match_id in (select match_id from scope)`,
    ]) {
      expect(
        check(sql, "select match_id from ask.matches where scouting"),
        sql,
      ).toEqual({
        ok: true,
      });
    }
    expectRefused(
      check(
        "with scouting_stats as (select 1 as match_id) select * from scouting_stats join scope on true",
      ),
      /A CTE may not be named "scouting_stats"/,
    );
  });
});

test.describe("checkAskSql — refuses", () => {
  test("an insert", () => {
    expectRefused(
      check("insert into ask.matches (match_id) values ('x')"),
      /must be a SELECT statement, not "insert"/,
    );
  });

  test("an update", () => {
    expectRefused(check("update ask.matches set i_won = true"), /not "update"/);
  });

  test("a delete", () => {
    expectRefused(check("delete from ask.matches"), /not "delete"/);
  });

  test("DDL", () => {
    expectRefused(check("create table t (id int)"), /not "create table"/);
    expectRefused(check("drop table ask.matches"), /not "drop table"/);
    expectRefused(
      check("select 1 from scope", "alter table ask.matches add column x int"),
      /not "alter table"/,
    );
  });

  test("two statements in one string", () => {
    expectRefused(
      check("select * from scope; select 1"),
      /exactly one statement, got 2/,
    );
    expectRefused(
      check(
        "select * from scope",
        "select match_id from ask.matches; delete from ask.matches",
      ),
      /exactly one statement/,
    );
  });

  test("a data-modifying CTE", () => {
    expectRefused(
      check(
        "with w as (delete from ask.matches returning match_id) select * from w join scope on true",
      ),
      /Unsupported syntax: "delete"/,
    );
    expectRefused(
      check(
        "with w as (insert into ask.matches (match_id) values ('x') returning match_id) select * from scope, w",
      ),
      /Unsupported syntax: "insert"/,
    );
  });

  test("a reference to public.users", () => {
    expectRefused(
      check("select u.email from public.users u join scope on true"),
      /"public\.users" is not an ask view/,
    );
  });

  test("a reference to an unqualified users", () => {
    expectRefused(
      check("select * from scope where match_id in (select id from users)"),
      /"users" is not one of the ask views/,
    );
  });

  test("any pg_catalog or information_schema relation", () => {
    expectRefused(
      check("select (select count(*) from pg_catalog.pg_class) from scope"),
      /"pg_catalog\.pg_class" is not an ask view/,
    );
    expectRefused(
      check("select table_name from information_schema.tables, scope"),
      /"information_schema\.tables" is not an ask view/,
    );
    // The bare catalog name resolves through search_path; it is still not a view.
    expectRefused(
      check("select relname from pg_class, scope"),
      /"pg_class" is not one of the ask views/,
    );
  });

  test("a function outside the allowlist", () => {
    expectRefused(
      check("select pg_sleep(1) from scope"),
      /Function "pg_sleep\(\)" is not on the allowlist/,
    );
    expectRefused(
      check("select current_setting('x') from scope"),
      /Function "current_setting\(\)" is not on the allowlist/,
    );
    expectRefused(
      check("select pg_catalog.count(*) from scope"),
      /Schema-qualified function "pg_catalog\.count\(\)"/,
    );
    expectRefused(
      check("select * from scope, generate_series(1, 10)"),
      /Function "generate_series\(\)"/,
    );
  });

  test("sql that does not reference scope", () => {
    expectRefused(
      check("select count(*) from ask.matches"),
      /sql must read from scope/,
    );
  });

  test("text the parser cannot parse", () => {
    expectRefused(
      check("select from where from scope"),
      /sql could not be parsed/,
    );
    expectRefused(
      check("select * from scope", "not sql at all"),
      /scope_sql could not be parsed/,
    );
    expectRefused(check("   "), /sql is empty/);
  });

  test("a relation inside the ask schema that is not one of the four views", () => {
    expectRefused(
      check("select * from ask.users u, scope"),
      /"ask\.users" is not one of the ask views/,
    );
  });

  test("a CTE that shadows scope or a view", () => {
    expectRefused(
      check(
        "with scope as (select match_id from ask.matches) select count(*) from scope",
      ),
      /A CTE may not be named "scope"/,
    );
    expectRefused(
      check(
        "with matches as (select 1 as match_id) select * from matches join scope on true",
      ),
      /A CTE may not be named "matches"/,
    );
  });

  test("scope_sql reading scope, with recursive, for update, and a parameter", () => {
    expectRefused(
      check("select * from scope", "select match_id from scope"),
      /scope_sql defines scope and may not read it/,
    );
    expectRefused(
      check(
        "with recursive r(n) as (select 1 union all select n + 1 from r) select * from r, scope",
      ),
      /not "with recursive"/,
    );
    expectRefused(
      check("select * from scope for update"),
      /Unsupported syntax: "update"/,
    );
    expectRefused(
      check("select * from scope where match_id = $1"),
      /Unsupported syntax: "parameter"/,
    );
    expectRefused(
      check("select current_user from scope"),
      /Keyword "current_user" is not allowed/,
    );
    expectRefused(
      check("select 'ask.matches'::regclass from scope"),
      /Cast to "regclass" is not allowed/,
    );
  });
});

test.describe("checkAskSql — allowlists", () => {
  test("the relation allowlist is the six ask views", () => {
    expect([...ASK_VIEWS]).toEqual([
      "matches",
      "match_stats",
      "points",
      "shots",
      "point_plays",
      "scouting_stats",
    ]);
  });

  test("ask.point_plays is readable, qualified or bare, and named in a refusal", () => {
    expect(
      check(
        `select serve_zone, count(*) filter (where i_won) as won, count(*) as points
         from ask.point_plays p
         where p.match_id in (select match_id from scope) and p.i_served
         group by serve_zone`,
      ),
    ).toEqual({ ok: true });
    expect(
      check(
        "select count(*) as double_faults from point_plays where match_id in (select match_id from scope) and i_served and serve_result in ('Out', 'Net') and serve_type = 'Second Serve'",
      ),
    ).toEqual({ ok: true });
    expectRefused(
      check("select * from ask.point_facts, scope"),
      /"ask\.point_facts" is not one of the ask views \(matches, match_stats, points, shots, point_plays, scouting_stats\)/,
    );
    expectRefused(
      check("select * from public.ask_point_facts, scope"),
      /is not an ask view; only ask\.matches, ask\.match_stats, ask\.points, ask\.shots, ask\.point_plays and ask\.scouting_stats may be read/,
    );
    expectRefused(
      check(
        "with point_plays as (select 1 as match_id) select * from point_plays join scope on true",
      ),
      /A CTE may not be named "point_plays"/,
    );
  });

  test("the function allowlist is one exported constant with the helpers the accept cases use", () => {
    for (const name of [
      "count",
      "avg",
      "round",
      "coalesce",
      "date_trunc",
      "row_number",
      "exists",
    ]) {
      expect(ASK_SQL_FUNCTION_ALLOWLIST.has(name)).toBe(true);
    }
    for (const name of [
      "pg_sleep",
      "current_setting",
      "setval",
      "generate_series",
      "pg_read_file",
    ]) {
      expect(ASK_SQL_FUNCTION_ALLOWLIST.has(name)).toBe(false);
    }
  });
});

test.describe("checkAskSql — a CTE cannot stand in for a catalog relation", () => {
  test("a CTE named like a pg_ relation is refused, wherever it is declared", () => {
    for (const sql of [
      "select a.x, p.rolname from (with pg_roles as (select 1 as x) select x from pg_roles) a, scope, pg_roles p",
      "with pg_settings as (select 1 as x) select x from pg_settings",
      "with PG_Proc as (select 1 as x) select x from PG_Proc",
    ]) {
      const got = checkAskSql({
        scopeSql: "select match_id from ask.matches",
        sql,
      });
      expect(got.ok, sql).toBe(false);
    }
  });

  test("an ordinary CTE is still allowed", () => {
    expect(
      checkAskSql({
        scopeSql: "select match_id from ask.matches",
        sql: "with per_match as (select match_id, count(*) as n from ask.points join scope using (match_id) group by 1) select max(n) as most from per_match",
      }).ok,
    ).toBe(true);
  });

  test("the calls the server-only door exists to keep out are refused", () => {
    for (const sql of [
      "select set_config('default_transaction_read_only', 'on', false) as x",
      "select pg_advisory_lock(1) as x",
      "select pg_notify('pgrst', 'reload schema') as x",
      "select pg_sleep(5) as x",
      "select current_setting('request.headers', true) as x",
      "select query_to_xml('select 1', true, true, '') as x",
      "select lo_get(1) as x",
      "select pg_catalog.set_config('a.b', 'c', false) as x",
    ]) {
      const got = checkAskSql({
        scopeSql: "select match_id from ask.matches",
        sql,
      });
      expect(got.ok, sql).toBe(false);
    }
  });
});

test.describe("the planner's errors guidance (ASK_PLAN_ERRORS_RULE)", () => {
  const FROM =
    "from ask.match_stats s join scope on scope.match_id = s.match_id";

  test("every error, summed across matches, passes", () => {
    const got = check(
      `select sum(s.unforced_errors + coalesce(s.forced_errors, 0)) as errors ${FROM} where s.side = 'me'`,
    );
    expect(got).toMatchObject({ ok: true });
  });

  test("forced errors that read null on a mixed scope pass", () => {
    const got = check(
      `select sum(s.unforced_errors) as unforced_errors, case when count(s.forced_errors) = count(*) then sum(s.forced_errors) end as forced_errors ${FROM} where s.side = 'me'`,
    );
    expect(got).toMatchObject({ ok: true });
  });
});

test.describe("shot speed is never read (single-camera speed is not accurate)", () => {
  const FROM = "from ask.shots sh join scope on scope.match_id = sh.match_id";

  test("naming speed_mph is refused, anywhere in either string", () => {
    expectRefused(
      check(`select avg(sh.speed_mph) ${FROM}`),
      /Shot speed is not available/,
    );
    expectRefused(
      check(`select sh.shot_type ${FROM} where sh.speed_mph > 100`),
      /Shot speed is not available/,
    );
    expectRefused(
      check(
        `select sh.shot_type ${FROM}`,
        "select match_id from ask.shots where speed_mph > 0",
      ),
      /Shot speed is not available/,
    );
  });

  test("a whole ask.shots row is refused, aliased or bare; its columns pass", () => {
    expectRefused(check(`select sh ${FROM}`), /whole ask\.shots row/);
    expectRefused(
      check(`select array_agg(sh) ${FROM}`),
      /whole ask\.shots row/,
    );
    expectRefused(
      check(
        "select count(shots) from ask.shots join scope on scope.match_id = shots.match_id",
      ),
      /whole ask\.shots row/,
    );
    expect(
      check(`select sh.shot_type, count(*) as n ${FROM} group by sh.shot_type`),
    ).toMatchObject({
      ok: true,
    });
  });

  test("a column-alias list is refused: a positional rename reaches speed_mph", () => {
    expectRefused(
      check(
        "select g from ask.shots x(a,b,c,d,e,f,g) join scope on scope.match_id = x.a",
      ),
      /column-alias list/,
    );
    expectRefused(
      check(
        "select t.a from (select sh.shot_type from ask.shots sh) t(a) join scope on true",
      ),
      /column-alias list/,
    );
  });

  test("alias.* anywhere is the whole row and is refused; bare count(*) passes", () => {
    for (const sql of [
      `select array_agg(sh.*) ${FROM}`,
      `select string_agg(sh.*::text, ',') ${FROM}`,
      `select coalesce(sh.*, null) ${FROM}`,
      `select count(distinct sh.*) ${FROM}`,
      `select 1 ${FROM} group by sh.*`,
      `select 1 ${FROM} order by sh.*`,
      `select row_number() over (order by sh.*) ${FROM}`,
      `select count(*) ${FROM} where sh.* = sh.*`,
    ]) {
      expectRefused(check(sql), /with \* or alias\.\*/);
    }
    expectRefused(
      check(
        FROM.replace("from", "select match_id from") +
          " where sh.* is not null",
      ),
      /with \* or alias\.\*/,
    );
    expect(check(`select count(*) as shots ${FROM}`)).toMatchObject({
      ok: true,
    });
  });

  test('a U&"..." escaped identifier is refused in either string', () => {
    expectRefused(check(`select sh.U&"speed\\005fmph" ${FROM}`), /U&/);
    expectRefused(check(`select U&"s\\0068" ${FROM}`), /U&/);
    expectRefused(
      check(
        `select sh.shot_type ${FROM}`,
        'select sh.U&"speed\\005fmph" as spd from ask.shots sh',
      ),
      /U&/,
    );
  });

  test("speed_mph in a join's USING list is refused", () => {
    expectRefused(
      check(
        "select count(*) from ask.shots a join ask.shots b using (speed_mph) join scope on scope.match_id = a.match_id",
      ),
      /Shot speed is not available/,
    );
    expect(
      check(
        "select count(*) from ask.shots a join ask.shots b using (match_id, point_number) join scope on scope.match_id = a.match_id",
      ),
    ).toMatchObject({ ok: true });
  });

  test("a * over ask.shots is refused; count(*) and * over other views pass", () => {
    expectRefused(check(`select * ${FROM}`), /Name the columns you need/);
    expectRefused(check(`select sh.* ${FROM}`), /Name the columns you need/);
    expect(check(`select count(*) as shots ${FROM}`)).toMatchObject({
      ok: true,
    });
    expect(
      check(
        "select * from ask.matches m join scope on scope.match_id = m.match_id",
      ),
    ).toMatchObject({ ok: true });
  });
});
