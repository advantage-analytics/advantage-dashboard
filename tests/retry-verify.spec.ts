import { expect, test } from "@playwright/test";
import { retryVerify } from "@/lib/services/splitstep/resubmit-job";
import type { Workspace } from "@/lib/workspace/types";

/**
 * What a retry tells the reservation about a person's check. An unspent paid
 * check must not be spent on a match it was not bought for.
 */

const personal = (plan: string | null): Workspace =>
  ({ kind: "personal", id: "u1", plan }) as unknown as Workspace;
const team = { kind: "team", id: "p1" } as unknown as Workspace;

const ask = (
  workspace: Workspace,
  parentVerify = false,
  held: boolean | Error = false,
) =>
  retryVerify({
    parentVerify,
    workspace,
    hasPaidVerifiedMatch: async () => {
      if (held instanceof Error) throw held;
      return held;
    },
  });

test.describe("a retry's verify", () => {
  test("a verified parent is retried verified", async () => {
    expect(await ask(personal("player"), true)).toBe(true);
    expect(await ask(team, true)).toBe(true);
  });

  test("a Player's AI match is retried as AI, whatever check is waiting", async () => {
    expect(await ask(personal("player"))).toBe(false);
  });

  test("a paid verified match still decides, as the reservation's default", async () => {
    expect(await ask(personal("player"), false, true)).toBeNull();
  });

  test("every other plan and a team are left to the reservation", async () => {
    expect(await ask(personal("player-pro"))).toBeNull();
    expect(await ask(personal(null))).toBeNull();
    expect(await ask(personal("free"))).toBeNull();
    expect(await ask(team)).toBeNull();
  });

  test("a failed read leaves the reservation to decide", async () => {
    expect(await ask(personal("player"), false, new Error("down"))).toBeNull();
  });
});
