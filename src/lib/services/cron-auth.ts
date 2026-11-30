/**
 * The bearer check in front of every scheduled route.
 *
 * `vercel.json` calls each `/api/cron/*` path with `Authorization: Bearer
 * $CRON_SECRET`. Those paths carry no session cookie (they are excluded from
 * `src/proxy.ts`'s matcher on purpose), so this check is the only thing
 * between the open internet and a service-role worker. Three rules follow:
 *
 *   1. The check runs FIRST: a route builds no admin client and calls no
 *      worker until the secret has matched.
 *   2. It fails CLOSED. An unset, blank or whitespace-only `CRON_SECRET`
 *      refuses every request, including one presenting an empty bearer.
 *   3. Nothing about the secret leaves the process. The comparison is over
 *      SHA-256 digests, so it is constant time AND equal length whatever was
 *      presented (a raw `timingSafeEqual` throws on a length mismatch, which
 *      is itself a length oracle).
 *
 * SERVER ONLY. Listed in `tests/client-bundle-boundary.spec.ts`.
 */

import { createHash, timingSafeEqual } from "node:crypto";

/** Why a request was refused. A slug for the log — never rendered. */
export type CronRefusal =
  | "secret_not_configured"
  | "no_authorization_header"
  | "not_bearer"
  | "empty_credential"
  | "credential_mismatch";

export type CronAuthOutcome =
  { ok: true } | { ok: false; refusal: CronRefusal };

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * `Authorization: Bearer <CRON_SECRET>`, and nothing else.
 *
 * The scheme is matched case-insensitively (HTTP says it is), but the shape
 * is exact: Vercel Cron always sends a bearer, so a bare secret in the header
 * is not a caller we have to accommodate, and accepting one would widen the
 * surface for no user.
 */
export function authorizeCronRequest(
  request: Request,
  secret: string | undefined,
): CronAuthOutcome {
  // Fail closed BEFORE looking at the request: with no secret configured
  // there is no credential that could be correct, so there is nothing to
  // compare and no reason to let the request reach anything.
  const configured = secret?.trim() ?? "";
  if (configured === "") return { ok: false, refusal: "secret_not_configured" };

  const header = request.headers.get("authorization");
  if (!header) return { ok: false, refusal: "no_authorization_header" };

  const match = /^Bearer(?:[ \t]+(.*))?$/i.exec(header.trim());
  if (!match) return { ok: false, refusal: "not_bearer" };

  const presented = (match[1] ?? "").trim();
  if (presented === "") return { ok: false, refusal: "empty_credential" };

  // Digests, not the values: equal length whatever was presented, so neither
  // the length nor any prefix of the secret is observable through timing.
  return timingSafeEqual(sha256(presented), sha256(configured))
    ? { ok: true }
    : { ok: false, refusal: "credential_mismatch" };
}
