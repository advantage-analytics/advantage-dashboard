import { redirect } from "next/navigation";
import { ClaimHeading } from "@/components/claim/claim-shell";
import { InviteOffer } from "@/components/join/invite-offer";
import { getPendingInvites } from "@/lib/data/pending-invites-server";
import { safeNext } from "@/lib/auth/safe-next";
import {
  isNotNow,
  joinTokenFromPath,
  notNowHref,
} from "@/lib/services/programs/join-links";
import {
  hasProfileName,
  splitRosterName,
} from "@/lib/services/programs/join-name";
import { resolveJoinStateOnce } from "@/lib/services/programs/join-state-server";
import { quotaHours } from "@/lib/services/programs/join-quota";
import { inviteSentence } from "@/lib/services/programs/join-role";
import { createClient } from "@/lib/supabase/server";
import { IdentifySignedIn } from "@/components/analytics/identify-signed-in";
import { OnboardingFlow } from "./onboarding-flow";

export const metadata = { title: "Set up your account" };

/**
 * First-run onboarding — Onboarding & Team Setup screens 1.2 through 1.4, plus
 * the junior branch's guardian step, 3.1 (1.1, the account screen, is the
 * existing auth flow and out of scope).
 *
 * The dashboard layout redirects here while `users.onboarded_at` is null; the
 * mirror-image check below is what makes the flow unreachable once it is set,
 * so a bookmarked /onboarding can never re-run the questions. Signed-out
 * visitors go to login like any protected page.
 *
 * Every branch renders `IdentifySignedIn`: this page, not `DashboardShell`, is
 * where a new account's first session lands, so it is the one that has to
 * tell PostHog who the browser belongs to.
 *
 * All four screens live in one client component — the step split is a branch
 * in the flow, not a route — and the answers persist through
 * `finishOnboarding` and `finishGuardianOnboarding` in `actions.ts`, which is
 * also where the routing table lives.
 *
 * ── Step zero: a live invitation is offered before the first question ───────
 * An account with a pending invitation is asked to accept it first, and only
 * the accounts with none are asked how they use Advantage. The invitation
 * already answers what those questions ask: who the person is on this
 * platform, and which dashboard they should open on. Asking anyway would have
 * someone pick a persona, land on a personal dashboard, and only then find the
 * program that was waiting for them the whole time — and accepting stamps
 * `onboarded_at` inside the action, so answering the questions afterwards
 * would be work nobody needs.
 *
 * "Not now" is a flag on a GET and writes nothing: `?not-now=1` falls straight
 * through to the name question, and the next visit without the flag offers
 * again. That is right rather than forgetful — the account is still
 * un-onboarded, so it is still being asked its first question, and the
 * invitation is still the better one.
 *
 * `quotaHours()` is server-only and is read here rather than inside
 * `InviteOffer`, which is a client component: the modules behind it carry the
 * vendor's internal name and must never reach a bundle.
 */
export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const query = await searchParams;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const next = safeNext(typeof query.next === "string" ? query.next : null);
  const joinToken = joinTokenFromPath(next);

  // The three reads below depend only on the verified user, not on each
  // other, so they run in one wave rather than three. The join state and the
  // invitation list are read speculatively — each branch below uses at most
  // one of them — because a wasted small read in parallel is cheaper than
  // a round trip in series in front of the first screen. The "Not now" flag
  // is known before any query, so a decline still never asks for the list.
  const [{ data: row }, join, invites] = await Promise.all([
    supabase
      .from("users")
      .select("onboarded_at, first_name, dob")
      .eq("id", user.id)
      .maybeSingle(),
    joinToken ? resolveJoinStateOnce(joinToken) : null,
    isNotNow(query) ? [] : getPendingInvites(supabase),
  ]);

  // Sent here by a join link, for the name and nothing else: joining marks the
  // account onboarded, so this is the only time the name step can run for
  // them (`sessionNeedsName`). Checked before the onboarded redirect below —
  // an account that finished onboarding some other way can still be nameless
  // — and only while the link still offers a Join button, so a stale or spent
  // `next` falls through to the ordinary flow instead of a dead end.
  if (join) {
    if (join.kind === "link_ready" || join.kind === "ready") {
      if (hasProfileName(row?.first_name as string | null | undefined)) {
        redirect(next);
      }
      return (
        <>
          <IdentifySignedIn userId={user.id} />
          <OnboardingFlow
            join={{
              next,
              programName: join.programName,
              // The coach's own spelling of this person, when their address is
              // already on the roster. An invitation carries no such name.
              ...splitRosterName(
                join.kind === "link_ready" ? join.rosterMatchName : null,
              ),
            }}
          />
        </>
      );
    }
  }

  if (row?.onboarded_at) redirect("/dashboard");

  if (invites.length > 0) {
    // Never with an empty list: this guard is what keeps `InviteOffer` from
    // rendering a pane with nothing in it.
    const single = invites.length === 1 ? invites[0] : null;
    // Each invitation carries its own allowance: a list can mix a college
    // and a club, and they do not draw the same tier.
    const offered = invites.map((invite) => ({
      ...invite,
      ...quotaHours({
        orgType: invite.programOrgType,
        pilotEligible: invite.programPilotEligible,
      }),
    }));

    return (
      // `OnboardingFlow`'s own frame, reused rather than `ClaimShell`: this is
      // still the first screen of onboarding, and the ✕ that shell carries
      // would offer an exit to a dashboard this account has not reached yet.
      // 720 is the width the offer pane's two columns of terms were drawn at.
      <div className="flex min-h-dvh items-center bg-[var(--surface-card)] px-6 py-24 sm:px-10">
        <IdentifySignedIn userId={user.id} />
        <div className="mx-auto w-full" style={{ maxWidth: 720 }}>
          <div className="flex min-w-0 flex-col" style={{ gap: 28 }}>
            <ClaimHeading
              gap={2}
              // One invitation is a program, so it is named. Several are a
              // choice, and naming one of them would answer it.
              eyebrow={single ? single.programName : "Invitations"}
              title="You've been invited"
              titlePadTop={8}
              body={
                single
                  ? inviteSentence(single)
                  : "Join one now, or continue and decide later."
              }
              bodyMax="58ch"
            />
            <InviteOffer
              invites={offered}
              notNowHref={notNowHref("/onboarding")}
              // The intercept runs before the name step, which is where the
              // date of birth is otherwise asked — so the offer asks.
              needsDob={!row?.dob}
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <IdentifySignedIn userId={user.id} />
      <OnboardingFlow />
    </>
  );
}
