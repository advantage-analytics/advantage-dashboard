import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import { getPersonalUsage } from "@/lib/data/usage-server";
import { getCreditHistory } from "@/lib/data/credits-server";
import { secondsLeft } from "@/lib/data/usage-format";
import { readPlanBilling } from "@/lib/billing/plan-fields";
import { parsePlanIntent } from "@/lib/billing/plan-intent";
import { dialogForIntent } from "@/lib/billing/plan-page-view";
import { plansOnSale } from "@/lib/billing/plans";
import { allowanceFor } from "@/lib/services/splitstep/allowance";
import {
  currentBillingMonth,
  formatPilotEnd,
  freeHoursReturnOn,
} from "@/lib/services/splitstep/config";
import { readCheckoutCode } from "@/lib/services/billing/checkout-code";
import { readInviteCard } from "@/lib/data/invite-server";
import {
  readOwnBillingRow,
  readOwnCreditRows,
  readOwnReferralGrants,
  type OwnCreditRow,
} from "@/lib/data/own-rows-server";
import { readCheckoutInviter } from "@/lib/services/affiliates/referral-hours";
import { readPlanRenewal } from "@/lib/services/billing/renewal";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { isPaidPlan, isProPlan, planFor } from "@/lib/user/plan";
import { PersonalPlan } from "@/components/dashboard/settings/personal-plan";
import { PlanSettings } from "@/components/dashboard/settings/plan-settings";
import { TeamPlanContent } from "@/components/dashboard/settings/plan-terms-content";
import type { HoursLot } from "@/lib/billing/video-hours-view";

/**
 * The Video hours card's lots: the viewer's credit rows still usable now
 * (unspent, unexpired), each with the friend an inviter's hours came from.
 */
function usableLots(
  rows: readonly OwnCreditRow[],
  friendNames: ReadonlyMap<string, string>,
): HoursLot[] {
  const now = Date.now();
  return rows
    .filter(
      (row) =>
        // A paid check waiting for its upload is not hours: the upload's
        // own Verify row says it is paid for.
        row.kind !== "check" &&
        row.remaining_seconds > 0 &&
        new Date(row.expires_at).getTime() > now,
    )
    .map((row) => ({ ...row, kind: row.kind as "ai" | "verified" }))
    .map((row) => ({
      kind: row.kind,
      seconds: row.remaining_seconds,
      expiresAt: row.expires_at,
      source: row.source,
      pack: row.pack,
      referralKey: row.referral_grant_key,
      friendName:
        friendNames.get(
          /^ref:(.+):inviter$/.exec(row.referral_grant_key ?? "")?.[1] ?? "",
        ) ?? null,
    }));
}

/**
 * Whether the viewer's free first match is unused: no live `free_match` row
 * on their own ledger. Service role, keyed to the session's own id: the
 * table's policy shows a user only rows they created, and a match uploaded
 * for them from the admin console was not. A failed read says used, so
 * nothing is promised.
 */
async function readFreeMatchOpen(userId: string): Promise<boolean> {
  const { count, error } = await createAdminClient()
    .from("processing_usage")
    .select("id", { count: "exact", head: true })
    .eq("account_id", userId)
    .eq("paid_basis", "free_match")
    .eq("released", false);
  return !error && (count ?? 0) === 0;
}

/**
 * Settings › Plan.
 *
 * Once plans are on sale (`plansOnSale()`), and from the day an account holds
 * a paid plan whatever the date, this is the viewer's OWN plan in every
 * workspace: `PlanSettings`, two cards, with `?plan=&period=` from the
 * landing site opening the checkout dialog on that plan.
 *
 * Until then it is the beta's page: a personal workspace gets hours, credits
 * and packs (`PersonalPlan`), and a team workspace its entitlement facts and
 * the note that program plans are arranged directly (`TeamPlanContent`).
 */
export default async function PlanPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const context = await getWorkspaceContext();
  if (!context) return null;

  const newPlans = plansOnSale() || isPaidPlan(context.viewer.plan);
  // The viewer's own workspace: the first one, always (`getWorkspaceContext`).
  const own = context.available.find(
    (workspace) => workspace.kind === "personal",
  );

  if (newPlans && own) {
    const query = await searchParams;
    const intent = parsePlanIntent(query.plan, query.period);
    const plan = planFor(context.viewer.plan).id;
    const allowance = allowanceFor(own);
    const [
      usage,
      billing,
      renewal,
      checkoutCode,
      invite,
      invitedBy,
      creditRows,
      freeMatchOpen,
    ] = await Promise.all([
      getPersonalUsage(own, currentBillingMonth()),
      readPlanBilling(await createClient(), context.viewer.id),
      // Asks Stripe, so only for someone it could have an answer about. The
      // id is the signed-in viewer's own.
      plan === "free"
        ? undefined
        : readPlanRenewal(createAdminClient(), context.viewer.id),
      // A code is for a first plan only (boards 2 and 2b).
      plan === "free"
        ? readCheckoutCode(createAdminClient(), context.viewer.id, {
            readRow: () => readOwnBillingRow(context.viewer.id),
            readPurchased: async () =>
              (await readOwnCreditRows(context.viewer.id)).some(
                (row) => row.source === "purchase",
              ),
          })
        : null,
      // The invite card (board 3) is the personal workspace's alone. A
      // failed read drops the card, never the page.
      context.active.kind === "personal"
        ? readInviteCard({
            userId: context.viewer.id,
            name: context.viewer.name,
            firstName: context.viewer.firstName,
          }).catch((error: unknown) => {
            console.error("[invite] could not read the invite card", error);
            return null;
          })
        : null,
      // Whose invite this account used, for the success line (board 4).
      readCheckoutInviter(createAdminClient(), context.viewer.id, undefined, {
        readMe: () => readOwnBillingRow(context.viewer.id),
        readGrants: () => readOwnReferralGrants(context.viewer.id),
      }).catch(() => null),
      // The Video hours card's lots: the same cached read the code strip
      // and the invite card make, so no request of its own. A failed read
      // keeps the one-figure card.
      readOwnCreditRows(context.viewer.id).catch(() => null),
      // A Free account's first match, once plans apply: open until a live
      // `free_match` row uses it. Offered only in the personal workspace,
      // the one it is spent in: the tile's Upload opens the active one.
      context.active.kind === "personal" &&
      plan === "free" &&
      allowance.windowed &&
      allowance.kind === "none"
        ? readFreeMatchOpen(context.viewer.id)
        : false,
    ]);
    // Inviter hours name the friend whose subscription earned them.
    const friendNames = new Map(
      (invite?.invites ?? []).map((row) => [row.id, row.name]),
    );
    const lots = creditRows ? usableLots(creditRows, friendNames) : undefined;
    return (
      <PlanSettings
        plan={plan}
        billing={billing}
        renewal={renewal}
        checkoutCode={checkoutCode}
        invite={invite}
        invitedBy={invitedBy}
        allowanceKind={allowance.kind}
        lots={lots}
        freeMatchOpen={freeMatchOpen}
        capSeconds={usage.capSeconds}
        planLeftSeconds={secondsLeft(usage.usedSeconds, usage.capSeconds)}
        extraSeconds={usage.creditSeconds}
        nextExtraExpiresAt={usage.nextCreditExpiresAt}
        resetsOn={usage.resetsOn ?? null}
        freeEnds={formatPilotEnd()}
        initialDialog={dialogForIntent(intent, plan, billing.period)}
        cleanUrl={query.plan !== undefined || query.period !== undefined}
      />
    );
  }

  if (context.active.kind === "team") return <TeamPlanContent />;

  const personal = context.active;
  const [usage, lots] = await Promise.all([
    getPersonalUsage(personal, currentBillingMonth()),
    getCreditHistory(personal.id),
  ]);

  return (
    <PersonalPlan
      freeCapSeconds={usage.capSeconds}
      freeLeftSeconds={secondsLeft(usage.usedSeconds, usage.capSeconds)}
      creditSeconds={usage.creditSeconds}
      grantedSeconds={usage.grantedSeconds}
      lots={lots}
      nextCreditExpiresAt={usage.nextCreditExpiresAt}
      pilot={personal.individualPilot === true}
      resetsOn={freeHoursReturnOn()}
      freeEnds={formatPilotEnd()}
      legacyPro={isProPlan(context.viewer.plan)}
    />
  );
}
