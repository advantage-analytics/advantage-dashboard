"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ErrorText } from "@/components/auth/form-error";
import { PersonAvatar } from "@/components/ui/person-avatar";
import { authHref } from "@/lib/auth/safe-next";
import {
  readSignedInAccount,
  signOutThisDevice,
  type SignedInAccount,
} from "@/lib/auth/signed-in-account";
import { getInitials } from "@/lib/data/match-utils";
import { advButton } from "@/lib/ui/adv-button";

/** `/login`, returning to the address this page was drawn for. */
function loginHref(): string {
  return authHref("/login", window.location.pathname + window.location.search);
}

/** Reads who is signed in, then draws the matching view. */
export function PageNotFoundBody() {
  // Undefined while checking: nothing is drawn, so neither version flashes.
  const [account, setAccount] = useState<SignedInAccount | null>();

  // When a page's own `notFound()` lands here, Next keeps that page's tab
  // title ("Today" on /admin) over the 404's.
  useEffect(() => {
    document.title = "Page not found · Advantage";
  }, []);

  useEffect(() => {
    let cancelled = false;
    readSignedInAccount()
      // A failed check offers sign-in, which names the account if there is one.
      .catch(() => null)
      .then((found) => {
        if (!cancelled) setAccount(found);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (account === undefined) return null;
  return <PageNotFoundView account={account} />;
}

/**
 * Naming the account is the point: the likeliest person here is a labeller or
 * an admin signed in with the wrong one.
 */
export function PageNotFoundView({
  account,
}: {
  account: SignedInAccount | null;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  if (!account) {
    return (
      <div className="flex flex-col items-start gap-6">
        <p className="text-body">
          This page doesn&rsquo;t exist, or you need to sign in to open it.
        </p>
        <button
          type="button"
          onClick={() => window.location.assign(loginHref())}
          className={advButton("primary")}
        >
          Sign in
        </button>
      </div>
    );
  }

  const switchAccount = async () => {
    setBusy(true);
    setFailed(false);
    if (!(await signOutThisDevice())) {
      setBusy(false);
      setFailed(true);
      return;
    }
    // A full load: every cached route belongs to the session that just ended.
    window.location.assign(loginHref());
  };

  return (
    <div className="flex flex-col gap-6">
      <p className="text-body">
        This page doesn&rsquo;t exist, or your account can&rsquo;t open it.
      </p>
      <div
        data-testid="not-found-account"
        className="flex items-center gap-3 rounded-[var(--radius-element)] bg-[var(--surface-page)] px-4 py-3.5"
      >
        <PersonAvatar
          initials={getInitials(account.name ?? account.email)}
          className="size-9 text-[12px]"
        />
        <div className="flex min-w-0 flex-col">
          <span className="text-micro">You&rsquo;re signed in as</span>
          <span className="truncate text-[13px] font-medium text-[var(--ink-900)]">
            {account.email}
          </span>
        </div>
      </div>
      <div className="flex flex-col items-start gap-2">
        <div className="flex flex-wrap items-center gap-4">
          <Link href="/dashboard" className={advButton("primary")}>
            Go to dashboard
          </Link>
          <button
            type="button"
            onClick={switchAccount}
            disabled={busy}
            className="cursor-pointer rounded-sm text-[12px] text-[var(--blue)] transition-colors duration-200 hover:text-[var(--blue-hover)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none disabled:opacity-50"
          >
            Use a different account
          </button>
        </div>
        {failed ? (
          <ErrorText>Couldn&rsquo;t sign you out. Try again.</ErrorText>
        ) : null}
      </div>
    </div>
  );
}
