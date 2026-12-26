import { cache } from "react";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

/**
 * The signed-in user, verified by Supabase Auth — one network round trip per
 * request, however many loaders ask.
 *
 * `getUser()` rather than `getClaims()`, because it also catches a session
 * revoked server-side, which a locally verified token would not until it
 * expires. `getClaimedUserId()` below is how a loader starts its reads
 * without waiting for this answer.
 *
 * `cache()`d, so inside one Server Component render the layout, the page and
 * every loader beneath them share one answer. Route handlers are not React
 * renders and get no memoisation — each call there still verifies.
 */
export const getAuthUser = cache(
  async function getAuthUser(): Promise<User | null> {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return user;
  },
);

/**
 * The user id the session cookie's access token carries, without asking the
 * auth server, so a loader can start its reads beside `getAuthUser()` rather
 * than after it. Null when there is no usable session.
 *
 * Access tokens are ES256-signed and `getClaims()` checks the signature
 * against the project's published keys, which the auth library keeps in
 * memory between requests. That is a hint and never the gate: a caller still
 * awaits `getAuthUser()` and discards what it read when the two ids differ.
 * Row-level security runs on the same token either way, so a read started
 * early can return nothing its owner could not already see.
 */
export const getClaimedUserId = cache(
  async function getClaimedUserId(): Promise<string | null> {
    const supabase = await createClient();
    return supabase.auth.getClaims().then(
      ({ data }) => data?.claims.sub ?? null,
      // An expired or malformed token throws here; `getAuthUser()` decides.
      () => null,
    );
  },
);
