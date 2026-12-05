"use client";

import { useState } from "react";
import posthog from "posthog-js";
import { AUTH_LINK } from "@/components/auth/auth-footer";
import { isPostHogConfigured } from "@/lib/posthog-client";
import { createClient } from "@/lib/supabase/client";

/**
 * "switch accounts" in the account sentence on `/oauth/consent`: the way out
 * for someone about to connect the wrong account. Signs out on this device
 * only (`scope: "local"`, as `SignedInCard` does) and goes to `/login`.
 *
 * It deliberately does not come back to this request. Whether Supabase Auth
 * will show one authorization to a second account is undocumented, so the
 * sentence around the link tells the person to connect again from the app:
 * true whichever way that behaves, where a silent return could dead-end on
 * the error page at the moment the link promised a way out.
 *
 * A failed sign-out leaves the session in place, so it stays here and says
 * so: leaving would only draw the same account again.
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
    // A full load: every cached route belongs to the session that just ended.
    window.location.assign("/login");
  };

  return (
    <>
      <button
        type="button"
        onClick={switchAccount}
        disabled={busy}
        className={`${AUTH_LINK} whitespace-nowrap disabled:opacity-50`}
      >
        switch accounts
      </button>
      {failed ? (
        <span role="alert" className="block text-[var(--error)]">
          Couldn&apos;t sign you out. Try again.
        </span>
      ) : null}
    </>
  );
}
