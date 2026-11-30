import { expect, test } from "@playwright/test";

import { authorizeCronRequest } from "@/lib/services/cron-auth";

/**
 * The bearer check in front of every `/api/cron/*` route. It is the only
 * thing between the open internet and a service-role worker, so each refusal
 * is pinned by name, and the fail-closed cases with it.
 */

const SECRET = "cron-secret-for-tests-0123456789abcdef";

function request(headers: Record<string, string>): Request {
  return new Request("https://app.example/api/cron/anything", { headers });
}

function bearer(value: string): Record<string, string> {
  return { authorization: `Bearer ${value}` };
}

const REFUSALS: Array<{
  name: string;
  headers: Record<string, string>;
  secret?: string | undefined;
  refusal: string;
}> = [
  {
    name: "no Authorization header at all",
    headers: {},
    refusal: "no_authorization_header",
  },
  {
    name: "a bearer with the wrong secret",
    headers: bearer("not-it"),
    refusal: "credential_mismatch",
  },
  {
    name: "a bearer with a prefix of the secret",
    headers: bearer(SECRET.slice(0, 16)),
    refusal: "credential_mismatch",
  },
  {
    name: "a bearer with the secret plus a suffix",
    headers: bearer(`${SECRET}x`),
    refusal: "credential_mismatch",
  },
  {
    name: "an empty bearer",
    headers: bearer(""),
    refusal: "empty_credential",
  },
  {
    name: "the raw secret with no Bearer scheme",
    headers: { authorization: SECRET },
    refusal: "not_bearer",
  },
  {
    name: "the secret under Basic",
    headers: { authorization: `Basic ${SECRET}` },
    refusal: "not_bearer",
  },
  {
    name: "the secret in a header of its own",
    headers: { "x-cron-secret": SECRET },
    refusal: "no_authorization_header",
  },
  {
    name: "the right bearer while CRON_SECRET is unset (fails closed)",
    headers: bearer(SECRET),
    secret: undefined,
    refusal: "secret_not_configured",
  },
  {
    name: "a blank CRON_SECRET matched by a blank bearer (fails closed)",
    headers: { authorization: "Bearer    " },
    secret: "   ",
    refusal: "secret_not_configured",
  },
];

for (const refused of REFUSALS) {
  test(`a cron request is refused for ${refused.name}`, () => {
    const secret = "secret" in refused ? refused.secret : SECRET;
    expect(authorizeCronRequest(request(refused.headers), secret)).toEqual({
      ok: false,
      refusal: refused.refusal,
    });
  });
}

test("every wrong credential gets the same answer, whatever its length", () => {
  for (const presented of ["a", "a".repeat(4096), `${SECRET}!`]) {
    expect(authorizeCronRequest(request(bearer(presented)), SECRET)).toEqual({
      ok: false,
      refusal: "credential_mismatch",
    });
  }
});

test("the matching bearer passes, and the scheme is matched case-insensitively", () => {
  expect(
    authorizeCronRequest(
      request({ authorization: `bEaReR ${SECRET}` }),
      SECRET,
    ),
  ).toEqual({ ok: true });
});
