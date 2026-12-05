import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { REQUEST_PATH_HEADER } from "@/lib/auth/request-path-header";
import {
  REFERRAL_COOKIE,
  REFERRAL_MAX_AGE_SECONDS,
  encodeReferral,
  referralFromSearchParams,
} from "@/lib/billing/referral";

/**
 * Refreshes the Supabase session cookie on every matched request.
 *
 * This exists because Server Components can *read* cookies but cannot write
 * them. `@supabase/ssr` rotates a refresh token by setting a new cookie, so
 * without a middleware doing it, the session never slides — it simply expires
 * and the user is bounced to /login mid-visit.
 *
 * It deliberately does NOT redirect. Route protection already lives in the
 * Server Component layouts that own each area — `dashboard/layout.tsx`,
 * `dashboard/team/layout.tsx` and `admin/layout.tsx` — where the guard sits
 * next to the workspace/role lookup it depends on. Duplicating that policy
 * here would mean two places encoding who may see what, kept in agreement by
 * remembering. An earlier version of this file did redirect, and its path
 * allowlist had already drifted: it would have bounced the Stripe and vendor
 * webhooks, the cron endpoint and the whole anonymous /claim funnel to /login.
 */
export async function updateSession(request: NextRequest) {
  // The path and query this request asked for, forwarded to Server Components
  // (which cannot read the URL on their own) so a layout's login gate can send
  // a signed-out visitor to `/login?next=…` and land them back here — an
  // internal "review this request" email links to `/admin/requests?id=…`.
  // Set, not appended: whatever a client sent under this name is overwritten.
  // It still goes through `safeNext()` before it is ever used as a redirect.
  request.headers.set(
    REQUEST_PATH_HEADER,
    `${request.nextUrl.pathname}${request.nextUrl.search}`,
  );

  // No session cookie, nothing to refresh: signed-out visitors, bots and
  // link-preview crawlers. Building the client and reading claims for them
  // spent Vercel active CPU on every request (the proxy was 28% of the
  // project's CPU in Oct–Nov 2026) to land on `{ data: null }` every time.
  if (!hasAuthCookie(request)) {
    return withReferral(request, NextResponse.next({ request }));
  }

  let supabaseResponse = NextResponse.next({
    request,
  });

  // With Fluid compute, don't put this client in a global environment
  // variable. Always create a new one on each request.
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({
            request,
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // Do not run code between createServerClient and supabase.auth.getClaims().
  // A simple mistake could make it very hard to debug issues with users being
  // randomly logged out.
  //
  // The call looks unused — its return value is discarded on purpose. Reading
  // the claims is what triggers the refresh-and-set-cookie path above, so
  // removing it would turn this middleware into an expensive no-op.
  //
  // `getClaims()` reports every `AuthError` (network, expired, bad signature)
  // as a `{ data: null, error }` return, which is why the result is not
  // checked. What it *throws* is narrower: `validateExp` raises a plain
  // `Error("Missing exp claim")` / `Error("JWT has expired")` while decoding
  // the cookie's access token, before any network call, and `getClaims`
  // rethrows anything that is not an `AuthError`. So this catch is reached only
  // by a cookie whose token cannot be validated — a stale, foreign-project or
  // hand-made one — never by a valid session. Without it that one cookie took
  // down every route in `src/proxy.ts`'s matcher with a 500 until it was gone.
  //
  // Deliberately no cookie clearing here and no redirect. Downstream
  // `getUser()` in the owning layouts already rejects the bad token and sends
  // the browser to /login; clearing here would add a second place that decides
  // session validity. Log the message and path only — never a cookie value.
  try {
    await supabase.auth.getClaims();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(
      `[updateSession] auth cookie could not be validated (${message}) on ${request.nextUrl.pathname}; leaving it for the layout's getUser() to reject`,
    );
  }

  // You *must* return this exact object. If you build a different response,
  // copy the cookies onto it first (`res.cookies.setAll(...)`) or the browser
  // and server fall out of sync and the session terminates early.
  return withReferral(request, supabaseResponse);
}

/**
 * An affiliate link's `?ref=CODE` (docs/plans/affiliate-program.md), kept for
 * 90 days so the account it brings in can be attributed when it is created
 * (`lib/billing/referral-server.ts`). Set on the response this proxy already
 * returns — never a redirect, and the URL is left as it is. A malformed code
 * sets nothing; whether the code exists is decided at account creation.
 */
function withReferral(
  request: NextRequest,
  response: NextResponse,
): NextResponse {
  const referral = referralFromSearchParams(request.nextUrl.searchParams);
  if (referral) {
    response.cookies.set(REFERRAL_COOKIE, encodeReferral(referral), {
      path: "/",
      maxAge: REFERRAL_MAX_AGE_SECONDS,
      sameSite: "lax",
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
    });
  }
  return response;
}

/**
 * Whether the request carries a Supabase session cookie: `@supabase/ssr` names
 * it `sb-<project-ref>-auth-token`, split into `.0`, `.1`… chunks when large.
 * The PKCE `-code-verifier` cookie matches too, which only means one more
 * harmless no-op refresh mid sign-in.
 */
function hasAuthCookie(request: NextRequest): boolean {
  return request.cookies
    .getAll()
    .some(({ name }) => name.startsWith("sb-") && name.includes("-auth-token"));
}
