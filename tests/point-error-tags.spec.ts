import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  loadMatchErrorTags,
  setPointErrorTag,
} from "@/lib/data/point-error-tags";
import {
  advantageErrorKind,
  canTagErrors,
  errorTagLine,
  isTaggableError,
  shownErrorKind,
  tagForChoice,
} from "@/lib/data/point-error-tags-logic";

/**
 * A workspace's own forced/unforced call on an error. It sits beside
 * Advantage's call, is set by whoever runs the match's workspace, and is
 * written only through `set_point_error_tag()`.
 */

test.describe("what can be tagged, and Advantage's own call", () => {
  test("an error can be tagged; a winner, a double fault and nothing cannot", () => {
    expect(isTaggableError("Forehand Unforced Error")).toBe(true);
    expect(isTaggableError("Backhand Forced Error")).toBe(true);
    expect(isTaggableError("Forced Error")).toBe(true);
    expect(isTaggableError("Forehand Winner")).toBe(false);
    expect(isTaggableError("Double Fault")).toBe(false);
    expect(isTaggableError(null)).toBe(false);
  });

  test("Advantage has a call only where the match's errors were judged", () => {
    expect(advantageErrorKind("Forehand Unforced Error", true)).toBe(
      "unforced",
    );
    expect(advantageErrorKind("Backhand Forced Error", true)).toBe("forced");
    // Not judged: "Unforced Error" there only means "an error".
    expect(advantageErrorKind("Forehand Unforced Error", false)).toBeNull();
    expect(advantageErrorKind("Forehand Winner", true)).toBeNull();
  });
});

test.describe("who may tag", () => {
  const team = { readOnly: false, teamMatch: true, isCreator: false };
  test("a team match: owner, coaches and staff, never its players", () => {
    for (const role of ["owner", "coach", "staff"] as const) {
      expect(canTagErrors({ ...team, role })).toBe(true);
    }
    expect(canTagErrors({ ...team, role: "player" })).toBe(false);
    expect(canTagErrors({ ...team, role: null })).toBe(false);
    // A player who uploaded the team's match still cannot.
    expect(canTagErrors({ ...team, role: "player", isCreator: true })).toBe(
      false,
    );
  });

  test("a personal match: the person who made it", () => {
    const personal = {
      readOnly: false,
      teamMatch: false,
      role: "owner" as const,
    };
    expect(canTagErrors({ ...personal, isCreator: true })).toBe(true);
    expect(canTagErrors({ ...personal, isCreator: false })).toBe(false);
  });

  test("never on a read-only report", () => {
    expect(
      canTagErrors({
        readOnly: true,
        teamMatch: false,
        role: "owner",
        isCreator: true,
      }),
    ).toBe(false);
  });
});

test.describe("what the row and the menu say", () => {
  test("the tag wins over Advantage's call; with none, Advantage's stands", () => {
    expect(shownErrorKind({ kind: "forced" }, "unforced")).toBe("forced");
    expect(shownErrorKind(null, "unforced")).toBe("unforced");
    expect(shownErrorKind(null, null)).toBeNull();
  });

  test("choosing Advantage's own call removes the tag instead of storing one", () => {
    expect(tagForChoice("forced", null, "unforced")).toBe("forced");
    expect(tagForChoice("unforced", { kind: "forced" }, "unforced")).toBeNull();
    // Already reads that way: nothing to send.
    expect(tagForChoice("unforced", null, "unforced")).toBeUndefined();
    expect(tagForChoice("forced", { kind: "forced" }, "unforced")).toBe(
      undefined,
    );
    // No call from Advantage: either kind is a tag of its own.
    expect(tagForChoice("unforced", null, null)).toBe("unforced");
    expect(tagForChoice("forced", { kind: "unforced" }, null)).toBe("forced");
  });

  test("the row names who changed it", () => {
    const names = new Map([["u2", "Sam Lee"]]);
    expect(errorTagLine(null, names, "u1")).toBeNull();
    expect(errorTagLine({ kind: "forced", taggedBy: "u2" }, names, "u1")).toBe(
      "Forced · changed by Sam Lee",
    );
    expect(
      errorTagLine({ kind: "unforced", taggedBy: "u1" }, names, "u1"),
    ).toBe("Unforced · changed by you");
    // Someone who has left, or a name that could not be read.
    expect(errorTagLine({ kind: "forced", taggedBy: null }, names, "u1")).toBe(
      "Forced · changed",
    );
    expect(errorTagLine({ kind: "forced", taggedBy: "u9" }, names, "u1")).toBe(
      "Forced · changed",
    );
  });
});

/** A browser client that answers one table read and records its calls. */
function client(over: {
  rows?: unknown[];
  readError?: string;
  names?: unknown[] | "throws";
  writeError?: string;
}) {
  const calls: [string, unknown][] = [];
  const supabase = {
    from: (table: string) => ({
      select: (columns: string) => ({
        in: async (column: string, ids: string[]) => {
          calls.push(["read", { table, columns, column, ids }]);
          return over.readError
            ? { data: null, error: { message: over.readError } }
            : { data: over.rows ?? [], error: null };
        },
      }),
    }),
    rpc: (name: string, args: unknown) => {
      calls.push([name, args]);
      if (name === "point_error_tag_authors") {
        return over.names === "throws"
          ? Promise.reject(new Error("offline"))
          : Promise.resolve({ data: over.names ?? [], error: null });
      }
      return Promise.resolve({
        error: over.writeError ? { message: over.writeError } : null,
      });
    },
  } as unknown as SupabaseClient;
  return { supabase, calls };
}

test.describe("reading and writing", () => {
  const row = {
    point_id: "p1",
    kind: "forced",
    tagged_by: "u2",
    tagged_at: "2026-12-22T10:00:00Z",
  };

  test("a match's tags come back with the names of who set them", async () => {
    const { supabase, calls } = client({
      rows: [row, { ...row, point_id: "p2", kind: "nonsense" }],
      names: [{ user_id: "u2", display_name: "Sam Lee" }],
    });
    const out = await loadMatchErrorTags(supabase, "m1", ["p1", "p2"]);
    expect(out).toEqual({
      ok: true,
      data: {
        // A kind this code does not know is left out, never guessed.
        tags: [
          {
            pointId: "p1",
            kind: "forced",
            taggedBy: "u2",
            taggedAt: "2026-12-22T10:00:00Z",
          },
        ],
        names: new Map([["u2", "Sam Lee"]]),
      },
    });
    expect(calls.map(([name]) => name)).toEqual([
      "read",
      "point_error_tag_authors",
    ]);
  });

  test("no points: nothing is asked", async () => {
    const { supabase, calls } = client({});
    expect((await loadMatchErrorTags(supabase, "m1", [])).ok).toBe(true);
    expect(calls).toEqual([]);
  });

  test("names that cannot be read leave the tags standing", async () => {
    const { supabase } = client({ rows: [row], names: "throws" });
    const out = await loadMatchErrorTags(supabase, "m1", ["p1"]);
    expect(out.ok && out.data.tags).toHaveLength(1);
    expect(out.ok && out.data.names.size).toBe(0);
  });

  test("a failed read is a refusal, not an empty match", async () => {
    const { supabase } = client({ readError: "denied" });
    expect(await loadMatchErrorTags(supabase, "m1", ["p1"])).toEqual({
      ok: false,
      error: "denied",
    });
  });

  test("a write goes through the function alone, null to remove", async () => {
    const { supabase, calls } = client({});
    expect((await setPointErrorTag(supabase, "p1", "forced")).ok).toBe(true);
    expect((await setPointErrorTag(supabase, "p1", null)).ok).toBe(true);
    expect(calls).toEqual([
      ["set_point_error_tag", { p_point_id: "p1", p_kind: "forced" }],
      ["set_point_error_tag", { p_point_id: "p1", p_kind: null }],
    ]);
    const refused = client({ writeError: "not allowed to tag this point" });
    expect(await setPointErrorTag(refused.supabase, "p1", "forced")).toEqual({
      ok: false,
      error: "not allowed to tag this point",
    });
  });
});

test.describe("the migration", () => {
  const sql = readFileSync(
    "supabase/migrations/20261222140000_point_error_tags.sql",
    "utf8",
  );
  test("the table is read by policy and written by the function alone", () => {
    expect(sql).toContain("enable row level security");
    expect(sql).toContain(
      "revoke all on public.point_error_tags from anon, authenticated",
    );
    expect(sql).toContain(
      "grant select on public.point_error_tags to authenticated",
    );
    expect(sql).not.toMatch(/for (insert|update|delete|all)\b/i);
  });
  test("neither function is open to a signed-out caller", () => {
    for (const fn of [
      "set_point_error_tag(uuid, text)",
      "point_error_tag_authors(uuid)",
    ]) {
      expect(sql).toContain(
        `revoke execute on function public.${fn} from public, anon`,
      );
    }
    expect(sql).not.toMatch(/to anon/);
  });
});
