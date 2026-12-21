import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

/**
 * `matches.to_check`: the stored "N to check". Offline: the migration's own
 * text, since the column decides whether a match reads as needing a look.
 */
const dir = resolve(process.cwd(), "supabase/migrations");
const file = readdirSync(dir).find((name) =>
  name.endsWith("_matches_to_check.sql"),
);
const sql = file ? readFileSync(resolve(dir, file), "utf8") : "";

test("the column is nullable, never negative, and only the server writes it", () => {
  expect(file).toBeTruthy();
  expect(sql).toMatch(/add column if not exists to_check integer/);
  expect(sql).toMatch(/check \(to_check is null or to_check >= 0\)/);
  // `matches` grants UPDATE to `authenticated`: the guard is what keeps a
  // player from editing their own number.
  expect(sql).toMatch(/before insert or update on public\.matches/);
  expect(sql).toMatch(/new\.to_check is distinct from old\.to_check/);
  expect(sql).toMatch(
    /revoke all on function public\.matches_guard_to_check\(\) from public, anon, authenticated/,
  );
});

test("the readers and writers name the column the migration adds", () => {
  const read = (path: string) =>
    readFileSync(resolve(process.cwd(), path), "utf8");
  expect(read("src/lib/services/labels/to-check.ts")).toContain(
    ".update({ to_check: left })",
  );
  expect(read("src/lib/data/matches-page-server.ts")).toContain("to_check");
  expect(read("src/lib/data/match-detail-server.ts")).toContain("to_check");
});
