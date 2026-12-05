"use client";

import { useState } from "react";
import posthog from "posthog-js";
import { AUTH_LINK } from "@/components/auth/auth-footer";
import { signOutToSwitchAccounts } from "@/lib/auth/switch-account";
import { isPostHogConfigured } from "@/lib/posthog-client";
import { createClient } from "@/lib/supabase/client";

/**
 * The sentence itself, with no state of its own: "To use another account,
 * switch accounts and {then}." and, after it, the line a failed sign-out
 * leaves. The failure sits after the full stop, never beside the link, so
 * the sentence is never broken in two by it.
 */
export function SwitchAccountText({
  then,
  busy,
  failed,
  onSwitch,
}: {
  /** How the sentence ends: what to do once switched. */
  then: string;
  busy: boolean;
  failed: boolean;
  onSwitch: () => void;
}) {
  return (
    <>
      To use another account,{" "}
      <button
        type="button"
        onClick={onSwitch}
        disabled={busy}
        className={`${AUTH_LINK} whitespace-nowrap disabled:opacity-50`}
      >
        switch accounts
      </button>{" "}
      and {then}.
      {failed ? (
        <span role="alert" className="block text-[var(--error)]">
          Couldn&apos;t sign you out. Try again.
        </span>
      ) : null}
    </>
  );
}

/**
 * The way out for someone about to connect the wrong account, as the end of
 * the account sentence on `/oauth/consent`. The link signs out on this
 * device only (`scope: "local"`, as `SignedInCard` does) and goes to
 * `/login` (`signOutToSwitchAccounts`).
 *
 * It deliberately does not come back to this request. Whether Supabase Auth
 * will show one authorization to a second account is undocumented, so the
 * sentence tells the person to connect again from the app: true whichever
 * way that behaves, where a silent return could dead-end on the error page
 * at the moment the link promised a way out.
 *
 * A failed sign-out leaves the session in place, so it stays here and says
 * so: leaving would only draw the same account again.
 */
export function SwitchAccountLink({ then }: { then: string }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const switchAccount = async () => {
    setBusy(true);
    setFailed(false);
    const left = await signOutToSwitchAccounts({
      signOut: () => createClient().auth.signOut({ scope: "local" }),
      // The next account's activity must not be filed under this one's person.
      resetAnalytics: () => {
        if (isPostHogConfigured) posthog.reset();
      },
      // A full load: every cached route belongs to the session that just ended.
      goTo: (path) => window.location.assign(path),
    });
    if (!left) {
      setBusy(false);
      setFailed(true);
    }
  };

  return (
    <SwitchAccountText
      then={then}
      busy={busy}
      failed={failed}
      onSwitch={switchAccount}
    />
  );
}
