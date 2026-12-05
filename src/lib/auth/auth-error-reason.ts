import { MISSING_TOKEN_ERROR } from "@/lib/auth/confirm-link";
import { toAuthError } from "@/lib/auth/error-messages";
import {
  EXPIRED_AUTHORIZATION_ERROR,
  MISSING_AUTHORIZATION_ERROR,
  OAUTH_UNAVAILABLE_ERROR,
  UNKNOWN_CLIENT_ERROR,
  UNREADABLE_AUTHORIZATION_ERROR,
} from "@/lib/auth/oauth-consent";

/**
 * Why `/error` was shown, as a fixed slug for `auth_error_shown`.
 *
 * The page renders whatever sentence its `?error=` carries, and every writer
 * of that address (`errorHref()` in the confirm and OAuth consent flows, the
 * Google callback) hands it one of a few written sentences. Each is matched
 * here by its exact text and named; anything else, including a hand-edited
 * address, is `other`. The sentence itself is never sent: the address is
 * open to anyone, so its text is free input.
 */
export type AuthErrorPageReason =
  | "link_expired"
  | "link_missing_token"
  | "rate_limited"
  | "network"
  | "auth_failed"
  | "oauth_missing_authorization"
  | "oauth_unknown_client"
  | "oauth_link_expired"
  | "oauth_unavailable"
  | "oauth_unreadable"
  | "none"
  | "other";

/** `toAuthError()`'s sentence for a Supabase phrase that leads to it. */
const translated = (supabasePhrase: string) =>
  toAuthError(new Error(supabasePhrase)).message;

const BY_MESSAGE: ReadonlyMap<string, AuthErrorPageReason> = new Map<
  string,
  AuthErrorPageReason
>([
  [translated("Token has expired or is invalid"), "link_expired"],
  [MISSING_TOKEN_ERROR, "link_missing_token"],
  [translated("rate limit"), "rate_limited"],
  [translated("fetch failed"), "network"],
  [translated(""), "auth_failed"],
  [MISSING_AUTHORIZATION_ERROR, "oauth_missing_authorization"],
  [UNKNOWN_CLIENT_ERROR, "oauth_unknown_client"],
  [EXPIRED_AUTHORIZATION_ERROR, "oauth_link_expired"],
  [OAUTH_UNAVAILABLE_ERROR, "oauth_unavailable"],
  [UNREADABLE_AUTHORIZATION_ERROR, "oauth_unreadable"],
]);

export function authErrorPageReason(
  message: string | null | undefined,
): AuthErrorPageReason {
  const text = message?.trim();
  if (!text) return "none";
  return BY_MESSAGE.get(text) ?? "other";
}
