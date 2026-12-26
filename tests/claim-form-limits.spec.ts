import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

import { tooLong } from "@/lib/services/programs/form-limits";

test("an ordinary request is let through, empty answers too", () => {
  expect(
    tooLong({
      email: "coach@school.edu",
      name: undefined,
      note: "",
      school: "University of North Carolina at Chapel Hill",
      team: "womens",
    }),
  ).toBeNull();
});

test("an answer nobody typed is refused, by its name", () => {
  expect(tooLong({ school: "x".repeat(4_000_000) })).toBe(
    "That school name is too long. Keep it to 200 characters.",
  );
  expect(tooLong({ note: "x".repeat(4001) })).toMatch(/note is too long/);
  expect(tooLong({ note: "x".repeat(4000) })).toBeNull();
});

test("every form that works signed out asks before it does anything", () => {
  const source = readFileSync(
    "src/lib/services/programs/claim-actions.ts",
    "utf8",
  );
  for (const action of [
    "startClaim",
    "resendClaim",
    "requestInvite",
    "raiseObjection",
    "submitUnlistedProgram",
  ]) {
    const body = source.split(`export async function ${action}(`)[1];
    expect(body, action).toBeDefined();
    const asks = body.indexOf("tooLong(input)");
    expect(asks, action).toBeGreaterThan(0);
    expect(asks, action).toBeLessThan(body.indexOf("await "));
  }
});

test("the sign-up on an invitation asks it of both names first", () => {
  const source = readFileSync(
    "src/lib/services/programs/join-actions.ts",
    "utf8",
  );
  const body = source.split("export async function createAccountAndAccept(")[1];
  const first = body.indexOf("await ");
  for (const name of ["firstName", "lastName"]) {
    const asks = body.indexOf(`tooLong({ name: input.${name} })`);
    expect(asks, name).toBeGreaterThan(0);
    expect(asks, name).toBeLessThan(first);
  }
});

test("an answer that is not text is refused, whatever its length says", () => {
  // The browser's types are not the server's: anything can be sent.
  const sent = (team: unknown) => tooLong({ team } as { team: string });
  expect(sent({ a: "x".repeat(1000) })).toMatch(/team/);
  expect(sent(["x".repeat(1000)])).toMatch(/team/);
  expect(sent(7)).toMatch(/team/);
  expect(sent(null)).toBeNull();
});
