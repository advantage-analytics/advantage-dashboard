"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  readSignedInAccount,
  signOutThisDevice,
  type SignedInAccount,
} from "@/lib/auth/signed-in-account";
import { safeNext } from "@/lib/auth/safe-next";
import { getInitials } from "@/lib/data/match-utils";
import { PersonAvatar } from "@/components/ui/person-avatar";
import FormHeader from "./form-header";
import { ErrorText } from "./form-error";
import AuthButton from "./auth-button";
import AuthFooter, { AUTH_LINK } from "./auth-footer";

/** Which auth page the card stands in for: it only changes the copy. */
export type SignedInMode = "login" | "sign-up";

const COPY: Record<SignedInMode, { eyebrow: string; description: string }> = {
  login: {
    eyebrow: "Sign in",
    description:
      "Carry on where you left off, or sign out to use a different account.",
  },
  "sign-up": {
    eyebrow: "Create account",
    description:
      "Carry on with this account, or sign out first if you meant to make a separate one.",
  },
};

/**
 * What `/login` and `/sign-up` draw for a visitor who is already signed in.
 *
 * Without it, someone arriving from a bookmark or the marketing site's
 * "Sign in" saw the ordinary form, picked a different Google account and
 * made a second Advantage account without noticing (2026-11, the case
 * behind this). The card names the account they are in and makes carrying
 * on the primary action; switching is the quiet way out.
 *
 * Switching signs out on this device only (`scope: "local"`, as
 * `SwitchAccountButton` does) — never the person's other sessions — then
 * reloads the same address, query string and all, so the form that comes
 * back still carries its `next`.
 */
export function SignedInCard({
  mode,
  account,
  next,
}: {
  mode: SignedInMode;
  account: SignedInAccount;
  /** The page's `?next=`, clamped again here: Continue goes there. */
  next?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const copy = COPY[mode];
  const destination = safeNext(next ?? null);
  const label = account.name ?? account.email;

  const switchAccount = async () => {
    setBusy(true);
    setFailed(false);
    // Reloading after a failed sign-out would only draw this card again, so a
    // failure stays here and says so.
    if (!(await signOutThisDevice())) {
      setBusy(false);
      setFailed(true);
      return;
    }
    // A full load: every cached route belongs to the session that just
    // ended, and the same address (query string included) re-reads the
    // session to draw the form.
    window.location.reload();
  };

  return (
    <div
      className="flex w-full max-w-[360px] flex-col gap-[24px]"
      style={{ animation: "fadeUp 0.5s ease-out" }}
    >
      <FormHeader
        eyebrow={copy.eyebrow}
        title="You're already signed in."
        description={copy.description}
      />

      <div
        data-testid="signed-in-account"
        className="flex items-center gap-[12px] rounded-[var(--radius-element)] bg-[var(--surface-page)] px-[16px] py-[14px]"
      >
        <PersonAvatar
          initials={getInitials(label)}
          className="size-[36px] text-[12px]"
        />
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-[13px] font-medium text-[var(--ink-900)]">
            {label}
          </span>
          {account.name && (
            <span className="text-body-sm truncate">{account.email}</span>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-[16px]">
        <AuthButton href={destination}>Continue to Advantage</AuthButton>

        <AuthFooter>
          <span className="text-body-sm">
            Not you?{" "}
            <button
              type="button"
              onClick={switchAccount}
              disabled={busy}
              className={`${AUTH_LINK} disabled:opacity-50`}
            >
              Use a different account
            </button>
          </span>
          {failed ? (
            <ErrorText>Couldn&apos;t sign you out. Try again.</ErrorText>
          ) : (
            <span className="text-micro">
              Signs you out on this device only.
            </span>
          )}
        </AuthFooter>
      </div>
    </div>
  );
}

/**
 * Draws the page's form unless the browser holds a live session, in which
 * case it draws `SignedInCard` in its place.
 *
 * Read in the browser so the auth pages keep the first paint they have: the
 * form is server-rendered as before and stays up while the check runs, so a
 * signed-out visitor never sees anything but the form and never pays for a
 * network call — `getSession()` reads the cookie, and with no session the
 * check ends there. Only a found session is confirmed with `getUser()`: a
 * revoked one would otherwise show the card, Continue would bounce off the
 * dashboard's gate back to `/login`, and the card would show again.
 */
export function SignedInGate({
  mode,
  next,
  children,
}: {
  mode: SignedInMode;
  next?: string;
  children: ReactNode;
}) {
  // Null covers both "still checking" and "signed out": either way the form
  // is what shows, so the two need no separate state.
  const [account, setAccount] = useState<SignedInAccount | null>(null);

  useEffect(() => {
    let cancelled = false;
    readSignedInAccount()
      .then((found) => {
        if (!cancelled) setAccount(found);
      })
      // A failed check leaves the form up, as a signed-out visit does.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  if (account)
    return <SignedInCard mode={mode} account={account} next={next} />;
  return <>{children}</>;
}
