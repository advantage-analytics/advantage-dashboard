"use client";

import { useState } from "react";
import posthog from "posthog-js";
import { AUTH_LINK } from "@/components/auth/auth-footer";
import { isPostHogConfigured } from "@/lib/posthog-client";
import { createClient } from "@/lib/supabase/client";

/**
 * "Switch account" beside the email on `/oauth/consent`: the way out for
 * someone about to connect the wrong account. Signs out on this device only
 * (`scope: "local"`, as `SignedInCard` does) and reloads the same address —
 * the page then finds no session and sends the person through `/login` with
 * this request as `next`, so the app's connection survives the switch.
 *
 * A failed sign-out leaves the session in place, so it stays here and says
 * so: reloading would only draw the same account again.
 */
export function SwitchAccountLink() {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const switchAccount = async () => {
    setBusy(true);
    setFailed(false);
    const { error } = await createClient()
      .auth.signOut({ scope: "local" })
      .catch((caught: unknown) => ({ error: caught }));
    if (error) {
      setBusy(false);
      setFailed(true);
      return;
    }
    // The next account's activity must not be filed under this one's person.
    if (isPostHogConfigured) posthog.reset();
    window.location.reload();
  };

  return (
    <>
      <button
        type="button"
        onClick={switchAccount}
        disabled={busy}
        className={`${AUTH_LINK} whitespace-nowrap disabled:opacity-50`}
      >
        Switch account
      </button>
      {failed ? (
        <span role="alert" className="block text-[var(--error)]">
          Couldn&apos;t sign you out. Try again.
        </span>
      ) : null}
    </>
  );
}
