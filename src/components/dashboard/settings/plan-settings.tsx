"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, CheckCircle2 } from "lucide-react";
import {
  SettingsCard,
  SettingsCardRow,
  SettingsCardTitle,
} from "@/components/dashboard/settings/settings-card";
import {
  noteIconCls,
  noteStripCls,
} from "@/components/dashboard/matches/new-match-wizard/styles";
import { CancelPlanDialog } from "@/components/dashboard/settings/cancel-plan-dialog";
import { PlanCheckoutDialog } from "@/components/dashboard/billing/plan-checkout-dialog";
import { OutArrow } from "@/components/ui/out-arrow";
import { StatePill } from "@/components/ui/state-pill";
import {
  purchaseNote,
  type CheckoutAccount,
  type CheckoutMode,
  type CheckoutResult,
  type PreviewState,
} from "@/lib/billing/checkout-view";
import {
  buildPlanPage,
  endingNote,
  hoursResetDay,
  isPastDue,
  resetNote,
  type PlanPageAction,
  type PlanPageInput,
  type PlanRenewal,
} from "@/lib/billing/plan-page-view";
import { PLAN_SETTINGS_PATH } from "@/lib/billing/plan-intent";
import { firstMonthEligible } from "@/lib/billing/plan-fields";
import type { CheckoutCodeAccount } from "@/lib/billing/checkout-code-view";
import { keepPlanAsIs } from "@/lib/billing/change-client";
import { requestPlanEnding } from "@/lib/billing/cancel-client";
import { requestBillingPortal } from "@/lib/billing/portal-client";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";
import { TEXT_ACTION_CLASS } from "@/lib/ui/text-action";
import { InviteCard } from "@/components/dashboard/settings/invite-card";
import { FirstMatchTile } from "@/components/dashboard/settings/first-match-tile";
import { VideoHoursCard } from "@/components/dashboard/settings/video-hours-card";
import { buildVideoHours } from "@/lib/billing/video-hours-view";
import type { InviteCardView } from "@/lib/data/invite-view";

const USAGE_HREF = "/dashboard/settings/usage";

/** Cancelling, or taking it back, from the press to Stripe's answer. */
type CancelState =
  | { state: "idle" | "canceling" | "keeping" }
  /** `message`: the last try failed, and the question is still open. */
  | { state: "asking"; message?: string }
  | { state: "keep-failed"; message: string };

/**
 * Settings › Plan once plans are on sale — the viewer's OWN plan, in a
 * personal workspace and a team one alike (a team's season plan is arranged
 * with us and shown in Admin, not bought here).
 *
 * Two cards for every player: _Video hours_ is one figure and one line (the
 * meter lives on Usage), and _Plan_ is rows — the plan, extra hours and, for
 * a subscriber, billing. What each row says is `buildPlanPage()`'s; every
 * button opens the one checkout dialog, the cancel question, or Stripe's
 * portal for the card and receipts. A monthly subscriber has a Pay yearly row too, and
 * after a failed payment the plan row's button is Update card (the portal).
 *
 * `initialDialog` is `?plan=&period=` from the landing site: the dialog opens
 * on it once and the query is dropped from the URL, so a reload does not
 * open it again.
 */
export function PlanSettings({
  initialDialog = null,
  cleanUrl = false,
  preview,
  yearlyPreview,
  checkoutCode = null,
  invite = null,
  invitedBy = null,
  ...page
}: PlanPageInput & {
  /** The invite card (board 3): personal workspace only, last on the page. */
  invite?: InviteCardView | null;
  /**
   * "Jordan L.", when this account signed up with a player's invite and has
   * not had its hour yet: the success line names it (board 4).
   */
  invitedBy?: string | null;
  /** A code for a first plan, saved or to type (boards 2 and 2b). */
  checkoutCode?: CheckoutCodeAccount | null;
  /** The dialog to open on arrival. */
  initialDialog?: CheckoutMode | null;
  /** The URL carried `?plan=` / `?period=`: drop them once read. */
  cleanUrl?: boolean;
  /** Fixed upgrade figures, for the design preview. */
  preview?: PreviewState;
  /** Fixed figures for the switch to yearly, for the design preview. */
  yearlyPreview?: PreviewState;
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<CheckoutMode | null>(initialDialog);
  const [done, setDone] = useState<CheckoutResult | null>(null);
  const [portal, setPortal] = useState<
    | { state: "idle" }
    | { state: "opening" }
    | { state: "failed"; message: string }
  >({ state: "idle" });
  const [cancel, setCancel] = useState<CancelState>({ state: "idle" });
  /** Cancelled in this visit: the strip says so once the page reads it too. */
  const [justCanceled, setJustCanceled] = useState(false);
  // The page's own figures are stale between a purchase and the re-read:
  // hold the buttons until it lands, so nobody buys the same plan twice.
  const [refreshing, startRefresh] = useTransition();

  /** What Stripe last answered here, for a re-read that could not ask it. */
  const [answered, setAnswered] = useState<PlanRenewal | null>(null);
  const input: PlanPageInput =
    answered && page.renewal?.kind === "unknown"
      ? { ...page, renewal: answered }
      : page;

  // Paid, but `/api/billing/confirm` never said so. Over once the page's own
  // figures move, which is the payment arriving; until then nothing is sold.
  const figures = `${input.plan}:${input.billing.period}:${input.extraSeconds}`;
  const [pendingAt, setPendingAt] = useState<string | null>(null);
  const paymentPending = pendingAt === figures;
  if (pendingAt !== null && !paymentPending) {
    // It arrived: the dialog's "on its way" line has nothing more to say.
    setPendingAt(null);
    setDialog(null);
  }

  // Back from Stripe's portal by the browser's Back: the page is restored as
  // it was left, mid-"Opening…", with nothing left to open.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) setPortal({ state: "idle" });
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  useEffect(() => {
    if (!cleanUrl) return;
    window.history.replaceState(null, "", PLAN_SETTINGS_PATH);
  }, [cleanUrl]);

  const view = buildPlanPage(input);
  const freeMatchTile = input.plan === "free" && input.freeMatchOpen === true;
  // Layout D, for a subscriber with its lots read; else the one-figure card.
  const split = input.lots
    ? buildVideoHours({
        plan: input.plan,
        allowanceKind: input.allowanceKind,
        capSeconds: input.capSeconds,
        planLeftSeconds: input.planLeftSeconds,
        resetNote: resetNote(input),
        pastDue: isPastDue(input),
        lots: input.lots,
      })
    : null;
  const account: CheckoutAccount = {
    plan: input.plan,
    period: input.billing.period,
    planLeftSeconds: input.planLeftSeconds,
    extraSeconds: input.extraSeconds,
    resetsOn: input.allowanceKind === "plan" ? hoursResetDay(input) : null,
    firstMonthEligible: firstMonthEligible(input.billing),
    code: checkoutCode,
    pastDue: isPastDue(input),
  };

  // One call for Manage billing and for Update card after a failed payment.
  const openPortal = async () => {
    setPortal({ state: "opening" });
    const answer = await requestBillingPortal();
    if (answer.ok) {
      window.location.assign(answer.url);
      return;
    }
    setPortal({ state: "failed", message: answer.message });
  };

  // Stripe has answered, but the page still reads as it did: `refreshing`
  // holds Cancel and Keep until the re-read lands.
  const changeEnding = async (keep: boolean) => {
    setCancel({ state: keep ? "keeping" : "canceling" });
    const answer = await requestPlanEnding(keep);
    if (!answer.ok) {
      setCancel({
        state: keep ? "keep-failed" : "asking",
        message: answer.message,
      });
      return;
    }
    setDone(null);
    setAnswered(answer.renewal);
    setJustCanceled(!keep);
    setCancel({ state: "idle" });
    startRefresh(() => router.refresh());
  };

  // A change waiting for renewal, taken back: the plan renews as it is.
  const keepChange = async () => {
    setCancel({ state: "keeping" });
    const answer = await keepPlanAsIs();
    if (!answer.ok) {
      setCancel({ state: "keep-failed", message: answer.message });
      return;
    }
    setDone(null);
    setCancel({ state: "idle" });
    startRefresh(() => router.refresh());
  };

  const control = (action: PlanPageAction | undefined) => {
    if (!action) return undefined;
    if (action.kind === "portal") {
      return (
        <button
          type="button"
          disabled={portal.state === "opening"}
          onClick={() => void openPortal()}
          className={advButton(action.tone, "sm")}
        >
          {portal.state === "opening" ? "Opening…" : action.label}
          {action.arrow && portal.state !== "opening" && (
            <ArrowUpRight className="size-3.5" strokeWidth={1.5} aria-hidden />
          )}
        </button>
      );
    }
    if (action.kind === "cancel") {
      return (
        <button
          type="button"
          disabled={refreshing || paymentPending}
          onClick={() => setCancel({ state: "asking" })}
          className={advButton("outline", "sm")}
        >
          {action.label}
        </button>
      );
    }
    if (action.kind === "keep") {
      return (
        <button
          type="button"
          disabled={refreshing || cancel.state === "keeping"}
          onClick={() => void changeEnding(true)}
          className={advButton("primary", "sm")}
        >
          {cancel.state === "keeping" ? "Keeping…" : action.label}
        </button>
      );
    }
    if (action.kind === "keep-change") {
      return (
        <button
          type="button"
          disabled={refreshing || cancel.state === "keeping"}
          onClick={() => void keepChange()}
          className={TEXT_ACTION_CLASS}
        >
          {cancel.state === "keeping" ? "Keeping…" : action.label}
        </button>
      );
    }
    if (action.kind === "quiet") {
      // A quiet text action on the plan row: "Change plan" opens the dialog
      // on a change that waits for renewal. With no `mode` (the design
      // page's scheduled mock) it does nothing.
      const mode = action.mode;
      return (
        <button
          type="button"
          onClick={mode ? () => setDialog(mode) : undefined}
          className={TEXT_ACTION_CLASS}
        >
          {action.label}
        </button>
      );
    }
    return (
      <button
        type="button"
        // Open while a payment is pending: the dialog then sells nothing and
        // is where it can be checked again.
        disabled={refreshing}
        onClick={() => setDialog(action.mode)}
        className={advButton(action.tone, "sm")}
      >
        {action.label}
      </button>
    );
  };

  const note = done
    ? purchaseNote(done, invitedBy)
    : justCanceled
      ? endingNote(input)
      : null;
  const cancelCopy = view.rows
    .map((row) => row.action)
    .find((action) => action?.kind === "cancel")?.copy;

  return (
    <div className="flex max-w-[640px] flex-col gap-5">
      {note && (
        <div className={noteStripCls} role="status">
          <CheckCircle2
            className={cn(noteIconCls, "text-[var(--ink-400)]")}
            strokeWidth={1.5}
            aria-hidden
          />
          <span className="min-w-0 flex-1 truncate">
            <span className="font-medium text-[var(--ink-900)]">
              {note.lead}
            </span>{" "}
            {note.rest}
          </span>
        </div>
      )}

      {freeMatchTile && <FirstMatchTile />}
      {/* Under the free match's tile only when the account holds hours of
          its own (a paid verified match, an invite's, an admin's): the tile
          must never hide them. */}
      {freeMatchTile && !input.lots?.length ? null : split ? (
        <VideoHoursCard hours={split} usageHref={USAGE_HREF} />
      ) : (
        <SettingsCard className="gap-2 bg-[var(--surface-card)]">
          <SettingsCardTitle
            trailing={
              <Link href={USAGE_HREF} className={TEXT_ACTION_CLASS}>
                See usage
                <OutArrow />
              </Link>
            }
          >
            Video hours
          </SettingsCardTitle>
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-title-lg text-[var(--ink-900)]">
              {view.hours.figure}
            </span>
            {view.hours.unit && (
              <span className="text-[12px] text-[var(--ink-600)]">
                {view.hours.unit}
              </span>
            )}
          </div>
          <span className="text-[12px] text-[var(--ink-600)]">
            {view.hours.line}
          </span>
        </SettingsCard>
      )}

      <SettingsCard className="bg-[var(--surface-card)]">
        <SettingsCardTitle className="mb-3">Plan</SettingsCardTitle>
        {view.rows.map((row) => (
          <SettingsCardRow
            key={row.id}
            label={
              row.id === "plan" ? (
                <span className="inline-flex items-center gap-2">
                  <span className="text-[13px] font-medium text-[var(--ink-900)]">
                    {row.label}
                  </span>
                  {row.pill && <StatePill>{row.pill}</StatePill>}
                </span>
              ) : (
                row.label
              )
            }
            description={
              row.id === "billing" && portal.state === "failed" ? (
                <span role="alert" className="text-[var(--danger)]">
                  {portal.message}
                </span>
              ) : row.id === "plan" && cancel.state === "keep-failed" ? (
                <span role="alert" className="text-[var(--danger)]">
                  {cancel.message}
                </span>
              ) : (
                row.description
              )
            }
            control={control(row.action)}
          />
        ))}
      </SettingsCard>

      {invite && <InviteCard view={invite} />}

      {cancelCopy && (
        <CancelPlanDialog
          open={cancel.state === "asking" || cancel.state === "canceling"}
          onOpenChange={(open) => {
            if (!open) setCancel({ state: "idle" });
          }}
          copy={cancelCopy}
          pending={cancel.state === "canceling"}
          error={cancel.state === "asking" ? (cancel.message ?? null) : null}
          onConfirm={() => void changeEnding(false)}
        />
      )}

      <PlanCheckoutDialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (open) return;
          setDialog(null);
          // The webhook may have landed while the "on its way" line was up.
          if (paymentPending) startRefresh(() => router.refresh());
        }}
        mode={dialog ?? { kind: "choose" }}
        account={account}
        paymentPending={paymentPending}
        onPaymentPending={() => {
          setPendingAt(figures);
          startRefresh(() => router.refresh());
        }}
        onPaymentReleased={() => setPendingAt(null)}
        preview={dialog?.kind === "yearly" ? yearlyPreview : preview}
        onDone={(result) => {
          setDialog(null);
          setPendingAt(null);
          setDone(result);
          startRefresh(() => router.refresh());
        }}
        // Nothing was bought: the plan row says what waits once re-read.
        onScheduled={() => {
          setDialog(null);
          setDone(null);
          startRefresh(() => router.refresh());
        }}
      />
    </div>
  );
}
