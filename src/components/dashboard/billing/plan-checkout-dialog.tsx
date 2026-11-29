"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import dynamic from "next/dynamic";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ArrowRight, Check, X } from "lucide-react";
import { CheckoutFormPending } from "@/components/dashboard/billing/checkout-form-pending";
import { CheckoutPanel } from "@/components/dashboard/billing/checkout-panel";
import {
  PendingBar,
  PendingRegion,
} from "@/components/dashboard/loading/pending";
import { ConfirmAside } from "@/components/ui/confirm-dialog";
import { LiveDots } from "@/components/ui/live-dots";
import { OutArrow } from "@/components/ui/out-arrow";
import { StatePill } from "@/components/ui/state-pill";
import {
  afterConfirmRefusal,
  afterUpgradeRefusal,
  buildCheckoutView,
  initialSelection,
  needsUpgradePreview,
  upgradeRequestFor,
  type CheckoutAccount,
  type CheckoutAction,
  type CheckoutMode,
  type CheckoutResult,
  type CheckoutRowView,
  type CheckoutSelection,
  type PreviewState,
  pendingSentence,
  type ReceiptView,
  type UpgradePreviewView,
} from "@/lib/billing/checkout-view";
import {
  buildPaymentSummary,
  paidActionName,
  type CheckoutTotals,
  type PaidAction,
} from "@/lib/billing/payment-summary";
import { personalPlan, type PlanPeriod } from "@/lib/billing/plans";
import { announceHoursBought } from "@/lib/billing/hours-signal";
import {
  PORTAL_TAB_BLOCKED,
  openBillingPortalTab,
} from "@/lib/billing/portal-client";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";

/** Stripe's fields, fetched only once Continue is pressed. */
const CheckoutPaymentForm = dynamic(
  () => import("@/components/dashboard/billing/checkout-payment-form"),
  { ssr: false, loading: () => <CheckoutFormPending /> },
);

/** Checkout cannot open without the publishable key. */
const CHECKOUT_CONFIGURED = Boolean(
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY,
);

/** The hour counts offered as one-click picks when buying extra hours. */
const HOUR_PICKS = [1, 2, 5, 10] as const;

type Refusal = { error?: string; code?: string } | null;

async function postJson(
  url: string,
  body?: unknown,
): Promise<{
  ok: boolean;
  status: number;
  body: Record<string, unknown> | null;
}> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const parsed = (await response.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  return { ok: response.ok, status: response.status, body: parsed };
}

const OFFLINE =
  "We couldn't reach the server. Check your connection and try again.";

/**
 * The one checkout — Choose a plan, extra hours, the upload wizard's paywall
 * and the Player → Player Pro upgrade, differing only by `mode` and the
 * account. Every line it draws comes from `buildCheckoutView()`
 * (`lib/billing/checkout-view.ts`); this file owns the shell and the money
 * movement, not the copy.
 *
 * A new plan and extra hours pay through Stripe's own fields IN the dialog
 * (`/api/billing/checkout`, then `/api/billing/confirm`), which widens for
 * that one step: the order on the brand panel, the form beside it, the panel
 * on top below 960px. It never redirects: in the wizard the picked video is
 * an in-memory `File`, and leaving the page would lose it and the trim. An upgrade and the switch to
 * yearly have no checkout — `/api/billing/upgrade` charges the card on file
 * and answers directly. A change at renewal (`scene: "change"`) is a mock:
 * its button closes the dialog and calls nothing.
 *
 * The shell is `AddHoursDialog`'s (the brand band, radio rows, an aside, a
 * quiet link left and one primary right), which stays for the months before
 * plans are on sale.
 */
export function PlanCheckoutDialog({
  open,
  onOpenChange,
  mode,
  account,
  onDone,
  onShortenTrim,
  sendsAfterPay = false,
  paymentPending = false,
  onPaymentPending,
  preview,
  refusal,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: CheckoutMode;
  account: CheckoutAccount;
  onDone: (result: CheckoutResult) => void;
  /** Shown as "Shorten the trim instead" when the wizard has a trim to shorten. */
  onShortenTrim?: () => void;
  /** The primary says "and send": the wizard carries on once it is paid. */
  sendsAfterPay?: boolean;
  /**
   * A payment went through but has not shown up yet. The dialog opens on the
   * "on its way" line with no Pay button, so nobody pays twice.
   */
  paymentPending?: boolean;
  /** Paid, but `/api/billing/confirm` never confirmed it. */
  onPaymentPending?: () => void;
  /**
   * The upgrade's figures, when the caller already holds them (the design
   * preview's fixtures). Left out, the dialog asks
   * `/api/billing/upgrade/preview` itself.
   */
  preview?: PreviewState;
  /** A refusal already on screen (the design preview's fixtures). */
  refusal?: string;
}) {
  const needed = mode.kind === "paywall" ? mode.neededSeconds : "none";
  const picked = mode.kind === "choose" ? `${mode.plan}:${mode.period}` : "";
  // Here, not in the body: the body is remounted when the payment is pending.
  const [unsure, setUnsure] = useState(false);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[rgba(13,13,13,0.4)] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        {open && (
          <PlanCheckoutContent
            // A fresh body per opening. Not keyed on the balance: a
            // background re-read must not throw away a checkout in progress.
            key={`${mode.kind}:${needed}:${picked}:${account.plan}:${paymentPending}`}
            mode={mode}
            account={account}
            onDone={onDone}
            onOpenChange={onOpenChange}
            onShortenTrim={onShortenTrim}
            sendsAfterPay={sendsAfterPay}
            startPending={paymentPending}
            startUnsure={unsure}
            onPaymentPending={(next) => {
              setUnsure(next);
              onPaymentPending?.();
            }}
            previewOverride={preview}
            initialProblem={refusal}
          />
        )}
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/**
 * The dialog's one error line. With `portalUrl` (the browser blocked the
 * billing tab) the sentence is followed by the address as a link, in the
 * place "Update card" held in the aside this line stands in for.
 */
export function CheckoutProblemLine({
  message,
  portalUrl,
}: {
  message: string;
  portalUrl?: string | null;
}) {
  return (
    <p role="alert" className="text-[12px] leading-[1.6] text-[var(--error)]">
      {message}
      {portalUrl && (
        <>
          {" "}
          <a
            href={portalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--blue)] hover:text-[var(--blue-hover)]"
          >
            Open billing
            <OutArrow />
          </a>
        </>
      )}
    </p>
  );
}

type Phase =
  | { kind: "choose" }
  /** `secret`: the session, asked for by the press that opened this step. */
  | {
      kind: "checkout";
      action: PaidAction;
      secret: Promise<string>;
    }
  /** The upgrade is charging the card on file. */
  | { kind: "working" }
  | { kind: "recording"; action: PaidAction }
  /** Paid, but it has not shown up yet. Never offers Pay again. */
  | { kind: "pending"; unsure: boolean };

function PlanCheckoutContent({
  mode,
  account,
  onDone,
  onOpenChange,
  onShortenTrim,
  sendsAfterPay,
  startPending,
  startUnsure,
  onPaymentPending,
  previewOverride,
  initialProblem,
}: {
  mode: CheckoutMode;
  account: CheckoutAccount;
  onDone: (result: CheckoutResult) => void;
  onOpenChange: (open: boolean) => void;
  onShortenTrim?: () => void;
  sendsAfterPay: boolean;
  startPending: boolean;
  /** That payment's answer from Stripe was lost: it may not be made. */
  startUnsure: boolean;
  onPaymentPending: (unsure: boolean) => void;
  previewOverride?: PreviewState;
  initialProblem?: string;
}) {
  const wantsPreview = needsUpgradePreview(mode, account);
  const [selection, setSelection] = useState<CheckoutSelection>(() =>
    initialSelection(mode, account),
  );
  const [phase, setPhase] = useState<Phase>(
    startPending
      ? { kind: "pending", unsure: startUnsure }
      : { kind: "choose" },
  );
  const [problem, setProblem] = useState<string | null>(initialProblem ?? null);
  /** The portal's address when no tab could be opened for it. */
  const [portalUrl, setPortalUrl] = useState<string | null>(null);
  const [fetched, setFetched] = useState<PreviewState>(
    wantsPreview && !previewOverride
      ? { status: "loading" }
      : { status: "idle" },
  );
  // Bumped to ask for the upgrade's figures again (`quote_changed`).
  const [previewNonce, setPreviewNonce] = useState(0);
  /** The server's word on the first-month discount, once checkout opens. */
  const [discounted, setDiscounted] = useState<boolean | null>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const sessionIdRef = useRef<string | null>(null);
  /** The latest checkout asked for: an earlier one's answer is dropped. */
  const requestRef = useRef(0);
  /** Stripe's figures for the open checkout. */
  const [totals, setTotals] = useState<CheckoutTotals | null>(null);
  const [paying, setPaying] = useState(false);

  const preview = previewOverride ?? fetched;
  // The switch to yearly names its period; the plan upgrade sends nothing.
  const yearly = upgradeRequestFor(mode, account) !== undefined;

  useEffect(() => {
    if (!wantsPreview || previewOverride) return;
    let cancelled = false;
    postJson(
      "/api/billing/upgrade/preview",
      yearly ? { period: "yearly" } : undefined,
    )
      .then(({ ok, body }) => {
        if (cancelled) return;
        setFetched(
          ok && body
            ? {
                status: "ready",
                preview: body as unknown as UpgradePreviewView,
              }
            : {
                status: "failed",
                message:
                  (body as Refusal)?.error ??
                  (yearly
                    ? "The switch to yearly couldn't be priced. Try again in a moment."
                    : "The upgrade couldn't be priced. Try again in a moment."),
              },
        );
      })
      .catch(() => {
        if (!cancelled) setFetched({ status: "failed", message: OFFLINE });
      });
    return () => {
      cancelled = true;
    };
  }, [wantsPreview, previewOverride, previewNonce, yearly]);

  const view = useMemo(
    () =>
      buildCheckoutView({
        mode,
        account,
        selection,
        preview,
        sendsAfterPay,
        canShortenTrim: Boolean(onShortenTrim),
      }),
    [mode, account, selection, preview, sendsAfterPay, onShortenTrim],
  );

  /**
   * Ask for a session. Called from a press, never from an effect or an
   * initializer, so one press opens exactly one session.
   */
  const openSession = async (action: PaidAction): Promise<string> => {
    const request = ++requestRef.current;
    const answer = await postJson(
      "/api/billing/checkout",
      action.kind === "plan"
        ? { kind: "plan", plan: action.plan, period: action.period }
        : { kind: "hours", hours: action.hours },
    ).catch(() => null);
    const body = answer?.body as {
      clientSecret?: string;
      sessionId?: string;
      firstMonthDiscount?: boolean;
      error?: string;
    } | null;
    const clientSecret = answer?.ok ? body?.clientSecret : undefined;
    const sessionId = body?.sessionId;
    if (request !== requestRef.current) throw new Error("superseded");
    if (!clientSecret || !sessionId) {
      const message = answer
        ? (body?.error ?? "Checkout couldn't open. Try again in a moment.")
        : OFFLINE;
      setProblem(message);
      setPhase({ kind: "choose" });
      throw new Error(message);
    }
    sessionIdRef.current = sessionId;
    setDiscounted(body?.firstMonthDiscount === true);
    return clientSecret;
  };

  /** Back to the rows: whatever the open checkout answers no longer counts. */
  const leaveCheckout = useCallback((message: string | null) => {
    requestRef.current += 1;
    setPaying(false);
    setProblem(message);
    setPhase({ kind: "choose" });
  }, []);
  const onFormFailed = useCallback(
    () => leaveCheckout("Checkout couldn't open. Try again in a moment."),
    [leaveCheckout],
  );

  const checkoutAction = phase.kind === "checkout" ? phase.action : null;

  const onComplete = useCallback(
    async (unsure: boolean) => {
      if (!checkoutAction) return;
      setPhase({ kind: "recording", action: checkoutAction });
      const sessionId = sessionIdRef.current;
      // Up to a few tries: the payment can settle a moment after Checkout says
      // it is complete, and the webhook may also land first (a no-op here).
      for (let attempt = 0; attempt < 6 && sessionId; attempt++) {
        const answer = await postJson("/api/billing/confirm", {
          sessionId,
        }).catch(() => null);
        if (answer?.ok && answer.body) {
          const body = answer.body as {
            kind?: string;
            hours?: number;
            seconds?: number;
            expiresAt?: string;
            plan?: string | null;
            period?: string | null;
          };
          if (body.kind === "hours") {
            announceHoursBought();
            onDone({
              kind: "hours",
              hours: body.hours ?? 0,
              seconds: body.seconds ?? 0,
              expiresAt: body.expiresAt ?? "",
            });
            return;
          }
          if (
            body.kind === "plan" &&
            (body.plan === "player" || body.plan === "player-pro")
          ) {
            onDone({
              kind: "plan",
              plan: body.plan,
              period: body.period === "yearly" ? "yearly" : "monthly",
            });
            return;
          }
          break;
        }
        const refusal = answer?.body as Refusal;
        const next = afterConfirmRefusal(
          answer && { status: answer.status, code: refusal?.code },
        );
        if (next === "refused") {
          setProblem(refusal?.error ?? "You already have a plan.");
          setPhase({ kind: "choose" });
          return;
        }
        if (next === "pending") break;
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      setPhase({ kind: "pending", unsure });
      onPaymentPending(unsure);
    },
    [checkoutAction, onDone, onPaymentPending],
  );

  const runUpgrade = useCallback(
    async (
      amounts: { payTodayCents: number; totalCents?: number },
      toYearly: boolean,
    ) => {
      setProblem(null);
      setPhase({ kind: "working" });
      const answer = await postJson("/api/billing/upgrade", {
        ...amounts,
        ...(toYearly ? { period: "yearly" } : {}),
      }).catch(() => null);
      if (answer?.ok && answer.body) {
        const body = answer.body as { plan?: string; period?: string };
        const plan = body.plan === "player" ? "player" : "player-pro";
        onDone(
          toYearly
            ? { kind: "yearly", plan, period: "yearly" }
            : {
                kind: "upgrade",
                plan,
                period: body.period === "yearly" ? "yearly" : "monthly",
              },
        );
        return;
      }
      const refusal = answer?.body as Refusal;
      // The figure moved since it was shown: fetch the new one, charge nothing.
      // Any other refusal leaves the quote on screen, row and amount.
      const next = afterUpgradeRefusal(preview, refusal?.code);
      if (next.refetch && !previewOverride) {
        setFetched(next.preview);
        setPreviewNonce((n) => n + 1);
      }
      setProblem(
        answer
          ? (refusal?.error ??
              (toYearly
                ? "The switch to yearly couldn't be made. Try again in a moment."
                : "The upgrade couldn't be made. Try again in a moment."))
          : OFFLINE,
      );
      setPhase({ kind: "choose" });
    },
    [onDone, preview, previewOverride],
  );

  /**
   * Stripe's portal in a NEW tab: the wizard behind this dialog holds an
   * in-memory video, so this page must not navigate away. When the browser
   * will not open one, the error line says so and carries the address as a
   * link, which a click of the user's own always opens.
   */
  const openCardPortal = async () => {
    setProblem(null);
    setPortalUrl(null);
    const answer = await openBillingPortalTab();
    if (answer.kind === "opened") return;
    if (answer.kind === "blocked") {
      setPortalUrl(answer.url);
      setProblem(PORTAL_TAB_BLOCKED);
      return;
    }
    setProblem(answer.message);
  };

  const onPrimary = () => {
    const action = view.action;
    if (!action) return;
    setProblem(null);
    if (action.kind === "upgrade") {
      const { payTodayCents, totalCents, period } = action;
      void runUpgrade({ payTodayCents, totalCents }, period === "yearly");
      return;
    }
    if (action.kind === "schedule") {
      // A mock: there is no endpoint that schedules a change. Close only.
      onOpenChange(false);
      return;
    }
    setDiscounted(null);
    setTotals(null);
    const secret = openSession(action);
    // Handled where it is asked for; the form only ever sees it resolve.
    secret.catch(() => {});
    setPhase({ kind: "checkout", action, secret });
  };

  const busy =
    phase.kind === "checkout" ||
    phase.kind === "working" ||
    phase.kind === "recording";
  const primaryDisabled =
    view.action === null ||
    // Only Stripe's form needs the publishable key.
    ((view.action.kind === "plan" || view.action.kind === "hours") &&
      !CHECKOUT_CONFIGURED);

  // A plan change, whose one press pays. By the scene, not the receipt: a
  // change that cannot be priced keeps its shape.
  const planChange = view.scene === "upgrade" || view.scene === "pay-yearly";

  // The payment step keeps its wide shape until the purchase is recorded.
  const payAction =
    phase.kind === "checkout" || phase.kind === "recording"
      ? phase.action
      : null;
  const summary = payAction
    ? buildPaymentSummary({
        action: payAction,
        firstMonth: discounted ?? account.firstMonthEligible,
        totals,
        sendsAfterPay,
        keepsVideo: mode.kind === "paywall",
      })
    : null;

  return (
    <DialogPrimitive.Content
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        // Not scrolled to: a tall dialog on a short screen opens at its title.
        primaryRef.current?.focus({ preventScroll: true });
      }}
      // z-[51]: Radix portals the content and the overlay separately, and
      // the content can land first in the DOM — at an equal z-index the
      // overlay would paint over the dialog and take its clicks.
      // Checkout is a form a stray click must not throw away.
      onInteractOutside={(event) => {
        if (phase.kind !== "choose") event.preventDefault();
      }}
      onEscapeKeyDown={(event) => {
        if (busy) event.preventDefault();
      }}
      className={cn(
        "fixed left-1/2 z-[51] max-w-[calc(100vw-32px)] -translate-x-1/2 rounded-[var(--radius-card)] bg-[var(--surface-card)] outline-none data-[state=open]:animate-in data-[state=open]:duration-300 data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-top-2 motion-reduce:data-[state=open]:slide-in-from-top-0",
        // The panel is a column of its own from 960px. Below that it is the
        // top band and the whole dialog scrolls, Pay staying at the foot. Its
        // height is the form's with every address field open from the start:
        // Stripe's address suggestions drop below their field, and a form at
        // its closed height would clip them.
        summary
          ? "top-[clamp(16px,6dvh,72px)] grid max-h-[calc(100dvh-clamp(16px,6dvh,72px)-24px)] w-[680px] grid-cols-[minmax(0,1fr)] overflow-y-auto min-[60rem]:min-h-[min(720px,calc(100dvh-clamp(16px,6dvh,72px)-24px))] min-[60rem]:w-[min(1120px,calc(100vw-64px))] min-[60rem]:grid-cols-[clamp(290px,33vw,400px)_minmax(0,1fr)] min-[60rem]:grid-rows-[minmax(0,1fr)] min-[60rem]:overflow-hidden"
          : planChange
            ? // A receipt makes it tall: less air around it, more inside.
              "top-6 max-h-[calc(100dvh-48px)] w-[540px] overflow-y-auto"
            : "top-10 max-h-[calc(100dvh-80px)] w-[540px] overflow-y-auto",
      )}
      style={{ boxShadow: "var(--shadow-floating)" }}
    >
      {summary && payAction ? (
        <>
          <CheckoutPanel
            summary={summary}
            onBack={
              phase.kind === "checkout" && !paying
                ? () => leaveCheckout(null)
                : undefined
            }
          />
          <div className="flex min-h-0 min-w-0 flex-col min-[60rem]:pt-11">
            {phase.kind === "checkout" ? (
              <CheckoutPaymentForm
                clientSecret={phase.secret}
                pay={summary.pay}
                terms={summary.terms}
                onTotals={setTotals}
                onPaying={setPaying}
                onPaid={onComplete}
                onFailed={onFormFailed}
              />
            ) : (
              <p
                role="status"
                className="px-6 py-10 text-[13px] text-[var(--ink-600)] sm:px-8 min-[75rem]:px-12"
              >
                Adding {paidActionName(payAction)} to your account…
              </p>
            )}
          </div>
          {phase.kind === "checkout" && (
            <DialogPrimitive.Close
              aria-label="Close"
              hidden={paying}
              className="absolute top-4 right-4 z-10 flex size-7 cursor-pointer items-center justify-center rounded-[var(--radius-element)] text-white/75 transition-colors outline-none hover:bg-white/15 hover:text-white focus-visible:shadow-[var(--focus-ring)] min-[60rem]:text-[var(--ink-500)] min-[60rem]:hover:bg-[var(--surface-subtle)] min-[60rem]:hover:text-[var(--ink-900)] touch:hit-area"
            >
              <X className="size-3.5" strokeWidth={1.5} aria-hidden />
            </DialogPrimitive.Close>
          )}
        </>
      ) : (
        <>
          <Band
            band={view.band}
            // Not while money is moving: the purchase is being made or recorded.
            closeHidden={phase.kind === "working"}
            compact={planChange}
          />

          {phase.kind === "choose" ? (
            <div className="flex flex-col gap-5 px-7 pt-6 pb-7">
              {view.periodPills && (
                <ChoicePills
                  label="Billing"
                  value={selection.period}
                  onChange={(period) =>
                    setSelection((current) => ({ ...current, period }))
                  }
                  options={[
                    { value: "monthly", label: "Monthly" },
                    { value: "yearly", label: "Yearly · 1 month free" },
                  ]}
                />
              )}
              {view.scene === "hours" && (
                <ChoicePills
                  label="Hours"
                  value={String(selection.hours)}
                  onChange={(hours) =>
                    setSelection((current) => ({
                      ...current,
                      hours: Number(hours),
                    }))
                  }
                  options={HOUR_PICKS.map((hours) => ({
                    value: String(hours),
                    label: `${hours}h`,
                  }))}
                />
              )}

              <div
                role={view.scene === "hours" ? undefined : "radiogroup"}
                aria-label={
                  view.scene === "hours" ? undefined : view.radioLabel
                }
                className="flex flex-col gap-2"
              >
                {view.rows.map((row) => (
                  <CheckoutRow
                    key={row.id}
                    row={row}
                    radio={view.scene !== "hours"}
                    onChoose={() => {
                      if (row.id === "current") return;
                      const choice = row.id;
                      setProblem(null);
                      setSelection((current) => ({ ...current, choice }));
                    }}
                  />
                ))}
              </div>

              {view.receipt && <Receipt receipt={view.receipt} />}

              {(problem ?? view.problem) ? (
                <CheckoutProblemLine
                  message={problem ?? view.problem ?? ""}
                  portalUrl={problem === PORTAL_TAB_BLOCKED ? portalUrl : null}
                />
              ) : view.receipt === "pending" ? (
                <span aria-hidden className="flex h-[19px] items-center">
                  <PendingBar className="h-2.5 w-4/5" />
                </span>
              ) : (
                view.aside && (
                  <ConfirmAside>
                    {view.aside}
                    {view.portalLink && (
                      <>
                        {" "}
                        <button
                          type="button"
                          onClick={() => void openCardPortal()}
                          className="cursor-pointer text-[var(--blue)] hover:text-[var(--blue-hover)]"
                        >
                          Update card
                          <OutArrow />
                        </button>
                      </>
                    )}
                    {view.sampleLink && (
                      <>
                        {" "}
                        <a
                          href="/dashboard/matches/sample"
                          target="_blank"
                          rel="noreferrer"
                          className="text-[var(--blue)] hover:text-[var(--blue-hover)]"
                        >
                          See a sample report
                        </a>
                        .
                      </>
                    )}
                  </ConfirmAside>
                )
              )}

              <div
                className={cn(
                  "flex items-center gap-2.5",
                  // Pay stays in view when a short screen scrolls the receipt.
                  planChange &&
                    "sticky bottom-0 -mx-7 -mt-2 -mb-7 bg-[var(--surface-card)] px-7 pt-3 pb-6",
                )}
              >
                {view.secondary === "Shorten the trim instead" &&
                onShortenTrim ? (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenChange(false);
                      onShortenTrim();
                    }}
                    className="cursor-pointer text-[12px] text-[var(--blue)] hover:text-[var(--blue-hover)]"
                  >
                    Shorten the trim instead
                  </button>
                ) : (
                  <DialogPrimitive.Close className="cursor-pointer text-[12px] text-[var(--blue)] hover:text-[var(--blue-hover)]">
                    Not now
                  </DialogPrimitive.Close>
                )}
                <span className="flex-1" />
                <button
                  ref={primaryRef}
                  type="button"
                  disabled={primaryDisabled}
                  onClick={onPrimary}
                  className={advButton("primary", "md")}
                >
                  {view.primary}
                  {/* No arrow on a plan change: pressing it pays, there is
                      no next step. */}
                  {!planChange && (
                    <ArrowRight
                      className="size-3.5"
                      strokeWidth={1.5}
                      aria-hidden
                    />
                  )}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-4 px-7 pt-5 pb-7">
              {phase.kind === "working" ? (
                <p
                  role="status"
                  className="py-6 text-[13px] text-[var(--ink-600)]"
                >
                  {view.working ??
                    `Upgrading you to ${personalPlan("player-pro").name}…`}
                </p>
              ) : (
                <>
                  <p
                    role="status"
                    className="pt-2 text-[13px] leading-[1.6] text-[var(--ink-700)]"
                  >
                    {pendingSentence(phase.kind === "pending" && phase.unsure)}
                  </p>
                  <div className="flex justify-end">
                    <DialogPrimitive.Close
                      className={advButton("outline", "md")}
                    >
                      Close
                    </DialogPrimitive.Close>
                  </div>
                </>
              )}
            </div>
          )}
        </>
      )}
    </DialogPrimitive.Content>
  );
}

/**
 * The mesh band: a 30px/36px light display line whose figure carries full
 * white and whose words step back to 80% (tone, not weight, separates lead
 * from trail), a 13px body, then a hairline row for the offer or the balance.
 */
function Band({
  band,
  closeHidden,
  compact,
}: {
  band: {
    lead: string;
    figure: string;
    trail: string;
    body: string;
    offer: string;
    offerDetail: string;
  };
  closeHidden: boolean;
  /** Less air, for the dialogs that carry a receipt. */
  compact: boolean;
}) {
  return (
    <div
      className={cn(
        "brand-mesh-gradient relative overflow-hidden px-7 text-white",
        compact ? "pt-5 pb-4" : "pt-6 pb-6",
      )}
    >
      <LiveDots />
      <div className="relative flex items-center gap-2.5">
        <Image
          src="/logos/logo.svg"
          alt="Advantage"
          width={320}
          height={57}
          className="h-[18px] w-auto brightness-0 invert"
        />
        <span className="flex-1" />
        <DialogPrimitive.Close
          aria-label="Close"
          hidden={closeHidden}
          className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-element)] text-white/75 transition-colors hover:bg-white/15 hover:text-white focus-visible:shadow-[0_0_0_2px_rgba(255,255,255,0.7)] focus-visible:outline-none touch:hit-area"
        >
          <X className="size-3.5" strokeWidth={1.5} aria-hidden />
        </DialogPrimitive.Close>
      </div>
      <DialogPrimitive.Title
        className={cn(
          compact ? "mt-5" : "mt-8",
          "relative text-[30px] leading-[36px] font-light tracking-[-0.6px] text-balance text-white/80",
        )}
      >
        {band.lead}{" "}
        <span className="whitespace-nowrap text-white tabular-nums">
          {band.figure}
        </span>
        {band.trail}
      </DialogPrimitive.Title>
      <DialogPrimitive.Description className="relative mt-3 max-w-[42ch] text-[13px] leading-[21px] tracking-[0.1px] text-pretty text-white/90">
        {band.body}
      </DialogPrimitive.Description>
      <div
        className={cn(
          "relative flex items-baseline gap-3 border-t border-white/25",
          compact ? "mt-4 pt-3" : "mt-6 pt-4",
        )}
      >
        <span className="text-[13px] font-medium text-white">{band.offer}</span>
        <span className="flex-1" />
        <span className="text-[12px] text-white/85 tabular-nums">
          {band.offerDetail}
        </span>
      </div>
    </div>
  );
}

/** What a plan change comes to; bars at the lines' own heights while priced. */
function Receipt({ receipt }: { receipt: ReceiptView | "pending" }) {
  if (receipt === "pending") {
    const line = (detail: boolean) => (
      <div className="flex justify-between gap-6">
        <span className="flex flex-col">
          <span className="flex h-5 items-center">
            <PendingBar className="h-2.5 w-28" />
          </span>
          {detail && (
            <span className="flex h-[18px] items-center">
              <PendingBar className="h-2.5 w-40" />
            </span>
          )}
        </span>
        <span className="flex h-5 items-center">
          <PendingBar className="h-2.5 w-14" />
        </span>
      </div>
    );
    return (
      <PendingRegion
        label="today's price"
        innerClassName="flex flex-col gap-2.5 px-0.5"
      >
        {line(true)}
        {line(true)}
        {line(false)}
        <div className="border-t border-[var(--border-hairline)] pt-3">
          {line(false)}
        </div>
      </PendingRegion>
    );
  }
  return (
    <div className="flex flex-col gap-2.5 px-0.5 text-[13px] leading-5 text-[var(--ink-900)] tabular-nums">
      {receipt.lines.map((line) => (
        <div key={line.label} className="flex justify-between gap-6">
          <span className="min-w-0">
            {line.label}
            {line.detail && (
              <span className="block text-[12px] leading-[18px] text-[var(--ink-500)]">
                {line.detail}
              </span>
            )}
          </span>
          <span className="shrink-0">{line.amount}</span>
        </div>
      ))}
      <div className="flex justify-between gap-6 border-t border-[var(--border-hairline)] pt-3 text-[14px] font-medium">
        <span>Due today</span>
        <span>{receipt.due}</span>
      </div>
    </div>
  );
}

const rowCls = (on: boolean) =>
  cn(
    "flex w-full items-center gap-3.5 rounded-[10px] border px-4 py-3 text-left transition-colors duration-200",
    on
      ? "border-[var(--blue)] bg-[var(--blue-pressed)] shadow-[0_0_0_1px_var(--blue)]"
      : "border-[var(--border-field)]",
  );

function RadioMark({ on }: { on: boolean }) {
  return (
    <span
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-full",
        on ? "bg-[var(--blue)]" : "border border-[var(--ink-300)]",
      )}
      aria-hidden
    >
      {on && <Check className="size-2.5 text-white" strokeWidth={3} />}
    </span>
  );
}

function CheckoutRow({
  row,
  radio,
  onChoose,
}: {
  row: CheckoutRowView;
  /** One of several ways to pay; false for the single extra-hours row. */
  radio: boolean;
  onChoose: () => void;
}) {
  const body = (
    <>
      {radio &&
        (row.selectable ? (
          <RadioMark on={row.selected} />
        ) : (
          <span className="size-4 shrink-0" aria-hidden />
        ))}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="inline-flex items-center gap-2 text-[13px] font-medium text-[var(--ink-900)]">
          {row.name}
          {row.pill && <StatePill>{row.pill}</StatePill>}
        </span>
        {row.pending ? (
          <PendingBar className="mt-1 inline-block h-2.5 w-44" />
        ) : (
          <span className="text-[11px] text-[var(--ink-500)]">{row.line}</span>
        )}
      </span>
      <span className="flex w-[112px] shrink-0 flex-col items-end leading-tight">
        {row.pending ? (
          <PendingBar className="my-1.5 inline-block h-3 w-14" />
        ) : (
          <span className="flex items-baseline gap-1.5">
            {row.was && (
              <s className="text-[12px] text-[var(--ink-400)]">{row.was}</s>
            )}
            <span
              className={cn(
                "text-[16px] leading-6 tabular-nums",
                row.id === "current"
                  ? "text-[var(--ink-500)]"
                  : "text-[var(--ink-900)]",
              )}
            >
              {row.price}
            </span>
          </span>
        )}
        {row.then && (
          <span className="text-[11px] whitespace-nowrap text-[var(--ink-500)]">
            {row.then}
          </span>
        )}
      </span>
    </>
  );

  return (
    <>
      {row.caption && (
        <span className="mt-2 mb-0.5 text-[11px] text-[var(--ink-500)]">
          {row.caption}
        </span>
      )}
      {radio && row.selectable ? (
        <button
          type="button"
          role="radio"
          aria-checked={row.selected}
          onClick={onChoose}
          className={cn(
            rowCls(row.selected),
            "cursor-pointer focus-visible:shadow-[0_0_0_2px_var(--blue)] focus-visible:outline-none",
            !row.selected && "hover:bg-[var(--surface-subtle)]",
          )}
        >
          {body}
        </button>
      ) : (
        <div
          className={rowCls(!radio)}
          {...(row.pending
            ? { role: "status", "aria-label": `${row.line}…` }
            : {})}
        >
          {body}
        </div>
      )}
    </>
  );
}

/**
 * The 28px view pills (`CountPills` in the admin console, same classes):
 * mutually exclusive, so `radio` roles.
 */
function ChoicePills<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex flex-wrap items-center gap-1.5"
    >
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(option.value)}
            className={cn(
              "h-7 cursor-pointer rounded-full border px-3 text-[12px] whitespace-nowrap tabular-nums transition-colors duration-200 focus-visible:shadow-[0_0_0_2px_var(--blue)] focus-visible:outline-none",
              on
                ? "border-[var(--border-medium)] bg-[var(--surface-subtle)] font-medium text-[var(--ink-900)]"
                : "border-[var(--border-hairline)] bg-[var(--surface-card)] text-[var(--ink-600)] hover:text-[var(--ink-900)]",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
