import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import {
  getPersonalUsage,
  getPersonalUsageMatches,
  getProgramUsageWithScouting,
} from "@/lib/data/usage-server";
import {
  planStandingFor,
  plansApplyTo,
  usageCardView,
} from "@/lib/billing/plan-copy";
import { plansHaveBegun } from "@/lib/billing/plans";
import { PersonalUsageCard } from "@/components/dashboard/settings/personal-usage-card";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import {
  extraHoursWord,
  formatHoursLong,
  formatResetDate,
  secondsLeft,
  isUnlimitedCap,
} from "@/lib/data/usage-format";
import {
  currentBillingMonth,
  formatPilotEnd,
  freeHoursReturnOn,
} from "@/lib/services/splitstep/config";
import { formatCreditDate, PLAN_HREF } from "@/lib/services/credits/packs";
import {
  SettingsCard,
  SettingsCardFootnote,
  SettingsCardTitle,
} from "@/components/dashboard/settings/settings-card";
import { TwoBucketMeter } from "@/components/dashboard/credits/two-bucket-meter";
import { ProgramUsageCard } from "@/components/dashboard/settings/program-usage-card";
import { TEXT_LINK_CLASS } from "@/lib/ui/text-action";
import {
  readReferralHours,
  referralSource,
} from "@/lib/services/affiliates/referral-hours";
import { readOwnReferralGrants } from "@/lib/data/own-rows-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Usage & quota" };

/** "from inviting Maya K.", or null when no referral hour is left. */
async function readReferralSource(userId: string): Promise<string | null> {
  const hours = await readReferralHours({
    client: await createClient(),
    admin: createAdminClient(),
    userId,
    // Shared with the Activity tray's read of the same rows.
    readGrants: () => readOwnReferralGrants(userId),
  });
  return referralSource(hours, new Date());
}

/**
 * Settings › Usage & quota.
 *
 * Two allowances, never added together. A player in a program has a personal
 * 2-hour cap for their own uploads AND a share of the program's 75; presenting
 * one number would mean a coach's team upload silently eating a player's
 * personal allowance, which is not what the ledger does.
 *
 * The personal card is always here, followed by one program card per team the
 * viewer belongs to — every team, not only the active workspace, so a coach
 * or player on two programs sees both ledgers without switching. The active
 * team leads; the rest keep the switcher's order.
 *
 * From January 1, 2027 this page is the viewer's own meter and history: the
 * personal card reads their plan (`PersonalUsageCard`, with the matches
 * analysed in the current hours window) and the program cards leave — a
 * team's hours live on its own page under Settings › Teams. The personal
 * card switches earlier for a player already on a paid plan
 * (`plansApplyTo()`).
 */
export default async function UsagePage() {
  const billingMonth = currentBillingMonth();
  const workspace = await getWorkspaceContext();
  if (!workspace) return null;

  // Always present — `getWorkspaceContext()` puts personal first.
  const personalWorkspace =
    workspace.available.find((candidate) => candidate.kind === "personal") ??
    workspace.active;

  // Before January 1 only: after it a team's hours are on its team page.
  const teams = (plansHaveBegun() ? [] : workspace.available)
    .filter((candidate) => candidate.kind === "team")
    .sort(
      (a, b) =>
        Number(b.id === workspace.active.id) -
        Number(a.id === workspace.active.id),
    );

  // Every read is independent of the others, so they go together rather than
  // one after the other; the workspace has to land first because it decides
  // which program cards exist at all.
  const plans = plansApplyTo(personalWorkspace);
  // Where a bonus hour came from (board 4). Chrome on the line, so a failed
  // read says nothing extra rather than failing the page. Started first, read
  // alongside the rest.
  const referralRead = plans
    ? readReferralSource(workspace.viewer.id).catch(() => null)
    : Promise.resolve(null);
  const [personal, analysed, ...programs] = await Promise.all([
    getPersonalUsage(personalWorkspace, billingMonth),
    // The plan card's "This month"; the beta's card has no such list.
    plans ? getPersonalUsageMatches(personalWorkspace) : [],
    ...teams.map((team) =>
      getProgramUsageWithScouting(team.id, billingMonth, team),
    ),
  ]);
  const referral = await referralRead;

  // E1 in the Credit Packs Mockups (docs/plans/2027-player-pricing.md): both buckets on one meter. Usage keeps the
  // ledger; Plan owns buying, so the packs are not repeated here.
  const personalUnlimited = isUnlimitedCap(personal.capSeconds);
  const personalBalance = {
    freeCapSeconds: personal.capSeconds,
    freeLeftSeconds: secondsLeft(personal.usedSeconds, personal.capSeconds),
    creditSeconds: personal.creditSeconds,
  };
  // Free hours with credits behind them: the headline is the TOTAL and the
  // split moves under the meter. Hours an admin added are "added", never
  // "credits" (`extraHoursWord`).
  const extraWord = extraHoursWord(
    personal.creditSeconds,
    personal.grantedSeconds,
  );
  const headlineTotal =
    personalBalance.freeLeftSeconds > 0 && personal.creditSeconds > 0;
  const creditsUntil = personal.nextCreditExpiresAt
    ? formatCreditDate(personal.nextCreditExpiresAt)
    : null;

  return (
    <div className="flex max-w-[640px] flex-col gap-5">
      {plans ? (
        <PersonalUsageCard
          view={usageCardView({
            standing: planStandingFor(personalWorkspace),
            usedSeconds: personal.usedSeconds,
            capSeconds: personal.capSeconds,
            creditSeconds: personal.creditSeconds,
            nextCreditExpiresAt: personal.nextCreditExpiresAt,
            matches: analysed,
            referral,
          })}
        />
      ) : (
        <SettingsCard className="gap-3 py-5">
          <SettingsCardTitle
            trailing={
              <span className="mono text-[11px] text-[var(--ink-600)]">
                {personalUnlimited ? (
                  "Unlimited"
                ) : headlineTotal ? (
                  <>
                    {formatHoursLong(
                      personalBalance.freeLeftSeconds + personal.creditSeconds,
                    )}{" "}
                    left
                  </>
                ) : (
                  <>
                    {formatHoursLong(personalBalance.freeLeftSeconds)} of{" "}
                    {formatHoursLong(personal.capSeconds)} free left
                  </>
                )}
              </span>
            }
          >
            Your analysis time
          </SettingsCardTitle>

          {!personalUnlimited && <TwoBucketMeter balance={personalBalance} />}

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[var(--ink-600)]">
            <span>
              {personal.creditSeconds <= 0
                ? "Credits: none"
                : `${
                    headlineTotal
                      ? `Free: ${formatHoursLong(personalBalance.freeLeftSeconds)} of ${formatHoursLong(personal.capSeconds)} this month · `
                      : ""
                  }${
                    extraWord === "added"
                      ? `Added: ${formatHoursLong(personal.creditSeconds)}${creditsUntil ? `, until ${creditsUntil}` : ""}`
                      : `Credits: ${formatHoursLong(personal.creditSeconds)}${creditsUntil ? ` · Next expire ${creditsUntil}` : ""}`
                  }`}
            </span>
            <span className="flex-1" />
            <Link
              href={PLAN_HREF}
              className={`${TEXT_LINK_CLASS} inline-flex items-center gap-1`}
            >
              Manage on Plan
              <ArrowRight className="size-3" strokeWidth={1.75} aria-hidden />
            </Link>
          </div>

          <SettingsCardFootnote>
            {personalUnlimited
              ? "Personal uploads only · Admin accounts have no monthly cap"
              : freeHoursReturnOn()
                ? `Personal uploads only · Free hours reset ${formatResetDate(personal.billingMonth)} · Free through ${formatPilotEnd()}`
                : `Personal uploads only · Free hours end ${formatPilotEnd()}`}
          </SettingsCardFootnote>
        </SettingsCard>
      )}

      {teams.map((team, index) => (
        <ProgramUsageCard
          key={team.id}
          program={team}
          initial={programs[index]}
          currentMonth={billingMonth}
        />
      ))}
    </div>
  );
}
