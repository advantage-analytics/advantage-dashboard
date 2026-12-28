import posthog from "posthog-js";
import { createClient } from "@/lib/supabase/client";
import { isPostHogConfigured } from "@/lib/posthog-client";

/**
 * Who this browser is signed in as, and signing it out: shared by
 * `SignedInCard` (`/login`, `/sign-up`) and the app's 404 page. Browser only.
 */

/** The account the browser is signed in as. `name` is null when none is on file. */
export interface SignedInAccount {
  name: string | null;
  email: string;
}

/**
 * Sign out on this device only (`scope: "local"`), never the person's other
 * sessions. False when it failed and the session is still in place: auth-js
 * reports that by returning `error`, not throwing.
 */
export async function signOutThisDevice(): Promise<boolean> {
  const { error } = await createClient()
    .auth.signOut({ scope: "local" })
    .catch((caught: unknown) => ({ error: caught }));
  if (error) return false;
  // As every other sign-out does: the next account's activity must not be
  // filed under this one's person.
  if (isPostHogConfigured) posthog.reset();
  return true;
}

/** Null when signed out, or when the session turns out to be revoked. */
export async function readSignedInAccount(): Promise<SignedInAccount | null> {
  const supabase = createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) return null;

  // The profile read runs beside the confirmation rather than after it: it
  // needs only the id the cookie already holds, and RLS limits it to that
  // row. Its result is used only once `getUser()` confirms the session.
  // The profile's name is the one the dashboard shows; the identity
  // provider's stands in when the profile has none yet (a Google account
  // before onboarding).
  const [
    {
      data: { user },
    },
    { data: row },
  ] = await Promise.all([
    supabase.auth.getUser(),
    supabase
      .from("users")
      .select("first_name, last_name")
      .eq("id", session.user.id)
      .maybeSingle(),
  ]);
  if (!user?.email) return null;
  const profileName = [row?.first_name, row?.last_name]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" ");
  const meta = user.user_metadata ?? {};
  const providerName =
    typeof meta.full_name === "string"
      ? meta.full_name
      : typeof meta.name === "string"
        ? meta.name
        : "";
  const name = profileName || providerName.trim() || null;

  return { name, email: user.email };
}
