import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { FREE_MATCH_HOURS } from "@/lib/billing/plans";
import { extraHourKind } from "@/lib/services/billing/checkout";

/**
 * The database stage of the January 2027 pricing
 * (docs/plans/2027-pricing-database.md), read from its migration. The live
 * database specs that exercise it skip against production, so these pin the
 * rules the SQL spells, word for word where a word is the rule.
 */

const SQL = readFileSync(
  path.join(
    process.cwd(),
    "supabase/migrations/20261217191754_plans_2027_hour_kinds.sql",
  ),
  "utf8",
);
const flat = (text: string) => text.replace(/\s+/g, " ");
const sql = flat(SQL);

test.describe("two kinds of hours", () => {
  test("video_credits.kind is ai or verified, and existing rows are ai", () => {
    expect(sql).toContain(
      "add column kind text not null default 'ai' constraint video_credits_kind_check check (kind in ('ai', 'verified'))",
    );
  });

  test("spending reads only the kind the match needs, in all three places", () => {
    expect(
      sql.match(/and vc\.kind = v_kind/g)?.length,
      "lock, balance and spend loop",
    ).toBe(3);
    expect(sql).toContain(
      "v_kind := case when v_verify then 'verified' else 'ai' end;",
    );
  });

  test("plan hours are the plan's own kind; an admin override covers either", () => {
    expect(sql).toContain(
      "v_plan_hours_fit := v_override is not null or (v_plan = 'player' and not v_verify) or (v_plan = 'player-pro' and v_verify);",
    );
  });

  test("Player Verified checks every match unless the caller says otherwise", () => {
    expect(sql).toContain("p_verify boolean default null");
    expect(sql).toContain(
      "v_verify := coalesce(p_verify, v_plan = 'player-pro');",
    );
  });

  test("bought extra hours are the buyer's plan's kind", () => {
    expect(extraHourKind("player-pro")).toBe("verified");
    expect(extraHourKind("player")).toBe("ai");
    expect(extraHourKind("free")).toBe("ai");
    expect(extraHourKind(null)).toBe("ai");
  });
});

test.describe("the free first match", () => {
  test("is a paid_basis of its own, one live row per account", () => {
    expect(sql).toContain(
      "check (paid_basis = any (array['plan', 'extra_hours', 'season', 'pilot', 'free_match']))",
    );
    expect(sql).toContain(
      "create unique index processing_usage_one_free_match on public.processing_usage (account_id) where paid_basis = 'free_match' and released = false;",
    );
  });

  test("is AI only, for an unpaid account, and as long as the plan module says", () => {
    expect(sql).toContain(
      `c_free_match_seconds constant integer := ${FREE_MATCH_HOURS} * 3600;`,
    );
    expect(sql).toContain(
      "if not v_paid and v_override is null and not v_verify and p_seconds <= c_free_match_seconds",
    );
  });

  test("does not count against a plan's hours", () => {
    expect(sql).toContain("and u.paid_basis is distinct from 'free_match';");
  });
});

test.describe("who checks a match", () => {
  test("the reservation writes processing_jobs.verify", () => {
    expect(sql).toContain(
      "alter table public.processing_jobs add column verify boolean not null default false;",
    );
    expect(sql).toContain(
      "update public.processing_jobs j set verify = v_verify where j.id = p_job_id;",
    );
  });

  test("labellers see verified matches and every team match, not AI-only ones", () => {
    expect(sql).toContain(
      "before.analysed or checked.verify or coalesce(paid.basis in ('season', 'pilot'), false)",
    );
    expect(sql).not.toMatch(/before\.analysed or paid\.basis is not null/);
  });
});

test("the reservation stays server-only", () => {
  expect(sql).toContain(
    "revoke execute on function public.reserve_plan_personal_quota( uuid, uuid, timestamptz, timestamptz, integer, integer, boolean ) from public, anon, authenticated;",
  );
  expect(sql).toContain(
    "grant execute on function public.reserve_plan_personal_quota( uuid, uuid, timestamptz, timestamptz, integer, integer, boolean ) to service_role;",
  );
});

test("only the server writes processing_jobs.verify", () => {
  const guard = flat(
    readFileSync(
      path.join(
        process.cwd(),
        "supabase/migrations/20261217195931_processing_jobs_guard_verify.sql",
      ),
      "utf8",
    ),
  );
  expect(guard).toContain("if current_user in ('authenticated', 'anon') and (");
  expect(guard).toContain("(tg_op = 'INSERT' and new.verify)");
  expect(guard).toContain(
    "(tg_op = 'UPDATE' and new.verify is distinct from old.verify)",
  );
  expect(guard).toContain(
    "before insert or update of verify on public.processing_jobs",
  );
});

test.describe("one verified match, bought outright", () => {
  const match = flat(
    readFileSync(
      path.join(
        process.cwd(),
        "supabase/migrations/20261217213905_verified_match_credit.sql",
      ),
      "utf8",
    ),
  );

  test("a paid match is a credit marked match", () => {
    expect(match).toContain("check (pack = any (array['1h', '5h', 'match']))");
  });

  test("an unspent paid match makes the next upload verified, unless the caller says otherwise", () => {
    expect(match).toContain(
      "v_verify := coalesce( p_verify, v_plan = 'player-pro' or exists ( select 1 from public.video_credits vc where vc.user_id = p_user_id and vc.pack = 'match' and vc.kind = 'verified' and vc.remaining_seconds > 0 and vc.expires_at > now() ) );",
    );
  });

  test("the paid match is spent first, so it pays for the upload it was bought for", () => {
    expect(match).toContain(
      "order by (vc.pack = 'match') desc, vc.expires_at, vc.created_at, vc.id",
    );
  });

  test("the reservation keeps its grants: create or replace, same signature", () => {
    expect(match).toContain(
      "create or replace function public.reserve_plan_personal_quota(",
    );
    expect(match).not.toMatch(/drop function/);
  });
});

test("a paid match makes one upload verified, not every upload after it", () => {
  const once = flat(
    readFileSync(
      path.join(
        process.cwd(),
        "supabase/migrations/20261218014310_match_credit_single_use.sql",
      ),
      "utf8",
    ),
  );
  expect(once).toContain(
    "and not exists ( select 1 from public.video_credit_spends sp where sp.credit_id = vc.id and sp.released = false )",
  );
  expect(once).toContain(
    "create or replace function public.reserve_plan_personal_quota(",
  );
  expect(once).not.toMatch(/drop function/);
});
