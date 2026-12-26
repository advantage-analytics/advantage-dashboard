"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import { useServerHoursLeft } from "@/components/dashboard/hours-left-provider";
import {
  BetaWelcomeDialog,
  useBetaWelcomeTerms,
} from "@/components/dashboard/beta-welcome-dialog";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { HoursRing } from "@/components/dashboard/shared/hours-ring";
import { PendingBar } from "@/components/dashboard/loading/pending";
import { onHoursBought } from "@/lib/billing/hours-signal";
import type { HoursLeft } from "@/lib/services/splitstep/quota";
import {
  planPillHref,
  planPillView,
  planStandingFor,
  plansApplyTo,
  type PlanStanding,
} from "@/lib/billing/plan-copy";
import { formatCreditDate, PLAN_HREF } from "@/lib/services/credits/packs";
import {
  currentBillingMonth,
  freeHoursReturnOn,
} from "@/lib/services/splitstep/config";
import {
  extraHoursWord,
  formatHoursLong,
  formatHoursShort,
  formatResetDate,
  isUnlimitedCap,
  monthName,
  usageFraction,
} from "@/lib/data/usage-format";

/**
 * The header's video-hours pill: the welcome dialog's brand band shrunk to a
 * pill, carrying the one number people come back for — video hours left.
 *
 * Once plans apply to the workspace (`plansApplyTo()`: January 1, 2027, or
 * earlier for a player already on a paid plan) the tag is the plan — Free,
 * Player, Player Pro, a team's plan, Pilot on a pilot team, No plan — and the
 * figure and tooltip are the resolver's (`PlanMeterPill`). A personal pill
 * goes to Settings › Plan; a team's goes to the team's own page.
 *
 * Until then it is the beta's pill (`BetaMeterPill`): a personal workspace's
 * goes to Settings › Plan, where hours and credits are bought (frames C1–C4
 * in the Credit Packs Mockups (docs/plans/2027-player-pricing.md)); a team
 * workspace's says Pilot and reopens the welcome dialog.
 *
 * The figure is the same peek the upload refuses on: the dashboard layout's
 * own read on a page load (`HoursLeftProvider`), `/api/splitstep/hours-left`
 * after that. Advisory: the reservation at submit time still decides.
 * Re-read on every navigation, because the header outlives pages and an
 * upload spends hours without remounting it — and when the plan the workspace
 * is on changes, or extra hours are bought, on the page already showing.
 */
export function BetaHeaderMeter() {
  const { active } = useWorkspace();
  const terms = useBetaWelcomeTerms();
  const hours = useHoursLeft();
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const tier = terms.tier ?? "beta";

  if (plansApplyTo(active)) {
    return (
      <PlanMeterPill
        standing={planStandingFor(active)}
        hours={hours}
        onClick={() => router.push(planPillHref(active))}
      />
    );
  }

  return (
    <>
      <BetaMeterPill
        tier={tier}
        hours={hours}
        onClick={() =>
          tier === "pilot" ? setOpen(true) : router.push(PLAN_HREF)
        }
      />
      <BetaWelcomeDialog open={open} onOpenChange={setOpen} terms={terms} />
    </>
  );
}

/**
 * The pill once plans apply: the plan's name as the tag, and the hours the
 * resolver counts. Its words are `planPillView()`'s, so every state can be
 * read without mounting it. `hours` is `"loading"` until the first answer
 * lands and `null` when the read failed, exactly as `BetaMeterPill` has it.
 */
export function PlanMeterPill({
  standing,
  hours,
  onClick,
}: {
  standing: PlanStanding;
  hours: PillHours | "loading" | null;
  onClick: () => void;
}) {
  const ready = hours !== "loading" && hours !== null ? hours : null;
  const view = ready ? planPillView(standing, ready) : null;
  return (
    <PillFrame
      name={standing.name}
      label={view?.label ?? `${standing.name} plan`}
      detail={
        view?.detail ??
        (hours === "loading"
          ? "Checking your video hours"
          : "Your plan and video hours")
      }
      ariaLabel={
        view?.ariaLabel ??
        (hours === "loading"
          ? `${standing.name}: checking video hours left`
          : standing.name)
      }
      state={hours === "loading" ? "loading" : ready ? "ready" : "failed"}
      share={view?.share ?? 0}
      onClick={onClick}
    >
      {view && (
        <>
          <span className="font-medium text-white">{view.figure.strong}</span>
          {view.figure.rest ? ` ${view.figure.rest}` : null}
        </>
      )}
    </PillFrame>
  );
}

/**
 * The pill's own markup, shared by the beta's and the plan's so they are one
 * control with two sets of words: the tag, the ring and the figure, inside
 * the tooltip. `failed` is a read that did not come back — the bare tag,
 * never a full ring and never a skeleton waiting on an answer that is not
 * coming.
 */
function PillFrame({
  name,
  label,
  detail,
  ariaLabel,
  state,
  share,
  onClick,
  children,
}: {
  name: string;
  label: string;
  detail: string;
  ariaLabel: string;
  state: "loading" | "ready" | "failed";
  share: number;
  onClick: () => void;
  /** The figure, drawn only when `state` is `ready`. */
  children: React.ReactNode;
}) {
  return (
    <ChromeTooltip label={label} detail={detail}>
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel}
        aria-busy={state === "loading" || undefined}
        className={cn(
          "brand-mesh-gradient mr-1 inline-flex h-7 cursor-pointer items-center gap-2 rounded-full pr-3 pl-1 text-white shadow-[0_1px_2px_rgba(59,130,246,0.35)] transition-[filter,transform] duration-[var(--duration-fast)] hover:brightness-105 active:scale-[0.97] motion-reduce:active:scale-100 touch:hit-area",
          "focus-filled",
          state !== "failed" && "max-md:pl-2",
        )}
      >
        {/* The tag gives way under 768px — the header there is 326px and
            the ring and hours are what the pill is for; the name is still
            the button's label. Kept when the read failed: then it is all
            the pill has. */}
        <span
          className={cn(
            "inline-flex h-5 items-center rounded-full bg-white/25 px-2 text-[9px] font-medium tracking-[0.08em] whitespace-nowrap uppercase",
            state !== "failed" && "max-md:hidden",
          )}
        >
          {name}
        </span>
        {state === "loading" && (
          <>
            <HoursRing share={null} tone="inverse" />
            {/* Sized to "1.5h left", the figure most people will see. */}
            <PendingBar tone="inverse" className="h-2 w-[46px]" />
          </>
        )}
        {state === "ready" && (
          <>
            <HoursRing tone="inverse" share={share} />
            <span className="tabular text-[12px] text-white/85">
              {children}
            </span>
          </>
        )}
      </button>
    </ChromeTooltip>
  );
}

type PillHours = Pick<HoursLeft, "remainingSeconds" | "capSeconds"> &
  Partial<
    Pick<
      HoursLeft,
      | "creditSeconds"
      | "grantedSeconds"
      | "nextCreditExpiresAt"
      | "resetsOn"
      | "freeMatchSeconds"
    >
  >;

/**
 * The pill itself, with no data of its own, so `/design` draws the same one.
 *
 * `hours` is `"loading"` until the first answer for this workspace lands: the
 * loaded shape with the tag as real text, the ring's bare track and one bar
 * where the figure goes, so nothing moves when it arrives. `null` is a read
 * that failed — the bare tag, never a full ring and never a skeleton that
 * waits on an answer that is not coming.
 *
 * Personal states (C1–C4): free hours left; running low (the ring stays
 * white, only the tooltip says it); free spent with credits, where the figure
 * is the credit balance; and out of everything. A fifth, between C1 and C3:
 * free hours left AND credits behind them — then the figure is the TOTAL and
 * the tooltip says the split. A player who was given 4h on top of the free 2
 * read "2h left" as "I still only have 2", because the 4 lived in the
 * tooltip's small print under the word "credits" — hours an admin added are
 * "added", never "credits" (`extraHoursWord`).
 */
export function BetaMeterPill({
  tier,
  hours,
  onClick,
  resetsOn,
}: {
  tier: "beta" | "pilot";
  hours: PillHours | "loading" | null;
  onClick: () => void;
  /**
   * "Oct 1". Fixed by `/design` so its preview does not drift by month. Null
   * means a personal player's free hours end rather than reset (December).
   */
  resetsOn?: string | null;
}) {
  const name = tier === "pilot" ? "Pilot" : "Beta";
  // The hours are a team's, so an empty allowance is "your team's" —
  // always true together with `tier`, so there is one flag to read, not two.
  const teamHours = tier === "pilot";
  const ready = hours !== "loading" && hours !== null ? hours : null;
  // An admin's personal workspace — no cap, so nothing to count down.
  const unlimited = ready !== null && isUnlimitedCap(ready.capSeconds);
  const credits = teamHours ? 0 : (ready?.creditSeconds ?? 0);
  // "added" when every credit lot was granted by an admin, else "credits".
  const word = extraHoursWord(credits, ready?.grantedSeconds ?? 0);
  const extraNoun = word === "added" ? "added hours" : "credits";
  const creditsUntil = ready?.nextCreditExpiresAt
    ? formatCreditDate(ready.nextCreditExpiresAt)
    : null;
  const freeOut = ready !== null && ready.remainingSeconds <= 0;
  // C3: free hours spent, credits carry it — the figure is credits.
  const onCredits = freeOut && credits > 0;
  const out = freeOut && credits <= 0;
  // Free hours left with credits behind them: the figure is the total.
  const withExtra = ready !== null && !unlimited && !freeOut && credits > 0;
  const total = (ready?.remainingSeconds ?? 0) + credits;
  // C2: running low on free hours with nothing behind them. The ring stays
  // white; only the tooltip says it (never amber, never red).
  const low =
    ready !== null &&
    !freeOut &&
    credits <= 0 &&
    ready.remainingSeconds <= ready.capSeconds * 0.2;
  // Only called once it is needed, so the two renders on every page load
  // never pay for the Date and Intl work behind the default.
  // A team's allowance resets every month; a player's free hours stop after
  // Dec 31, so in December there is no date to promise them.
  // A team's own answer rides on the hours read (`HoursLeft.resetsOn`): the
  // day its window turns over, or null for a team with nothing to come back.
  const resetsOnOrDefault = () =>
    resetsOn !== undefined
      ? resetsOn
      : teamHours
        ? ready?.resetsOn !== undefined
          ? ready.resetsOn
          : formatResetDate(currentBillingMonth())
        : freeHoursReturnOn();

  const freeOf = ready
    ? `${formatHoursShort(ready.remainingSeconds)} of ${formatHoursShort(ready.capSeconds)}`
    : "";

  const label = unlimited
    ? "Unlimited video hours"
    : !ready || teamHours
      ? `Free during the ${tier}`
      : out
        ? "Out of video hours"
        : onCredits
          ? `Using your ${extraNoun}`
          : withExtra
            ? `${formatHoursShort(total)}h left · ${formatHoursShort(ready.remainingSeconds)}h free + ${formatHoursShort(credits)}h ${word}`
            : low
              ? "Running low"
              : `Free during the ${tier}`;

  // The credit half of the split tooltip: what they are, and how long they last.
  const extraSentence = `${word === "added" ? `The ${formatHoursLong(credits)} added to your account` : `Your ${formatHoursLong(credits)} in credits`}${
    creditsUntil ? ` last until ${creditsUntil}` : " are used after them"
  }.`;

  const detail =
    hours === "loading"
      ? "Checking your video hours"
      : !ready
        ? `About the ${tier}`
        : unlimited
          ? "Admin accounts have no monthly cap. Click for Plan."
          : teamHours
            ? out
              ? outOfHoursDetail(ready, true, resetsOnOrDefault())
              : `${freeOf} video hours left`
            : out
              ? resetsOnOrDefault()
                ? `Free hours come back ${resetsOnOrDefault()}. Click to add credits.`
                : "Free hours have ended. Click to add credits."
              : onCredits
                ? `Free hours are used for ${monthName(currentBillingMonth())}. ${formatHoursLong(credits)} ${word === "added" ? "of added hours" : "in credits"} left.`
                : withExtra
                  ? ready.remainingSeconds >= ready.capSeconds
                    ? `Your ${formatHoursShort(ready.capSeconds)} free hours ${
                        resetsOnOrDefault()
                          ? `reset ${resetsOnOrDefault()}`
                          : "end this month"
                      } and are used first. ${extraSentence} Click for Plan.`
                    : `${freeOf} free hours left this month, used first. ${extraSentence} Click for Plan.`
                  : low
                    ? resetsOnOrDefault()
                      ? `${freeOf} free hours left. They reset ${resetsOnOrDefault()}, or add credits on Plan.`
                      : `${freeOf} free hours left, the last before they end. Add credits on Plan.`
                    : `${freeOf} free hours left this month. Click for Plan.`;

  const ariaLabel =
    hours === "loading"
      ? `${name}: checking video hours left`
      : !ready
        ? name
        : out
          ? resetsOnOrDefault()
            ? `${name}: out of video hours until ${resetsOnOrDefault()}`
            : `${name}: out of video hours`
          : `${name}: ${detail}`;

  // The ring is the free allowance; with credits behind it, the total against
  // free cap plus credits; on credits alone it reads full (C3), out of
  // everything it reads empty (C4).
  const share = !ready
    ? 0
    : unlimited || onCredits
      ? 1
      : 1 -
        usageFraction(
          ready.capSeconds - ready.remainingSeconds,
          ready.capSeconds + (withExtra ? credits : 0),
        );

  return (
    <PillFrame
      name={name}
      label={label}
      detail={detail}
      ariaLabel={ariaLabel}
      state={hours === "loading" ? "loading" : ready ? "ready" : "failed"}
      share={share}
      onClick={onClick}
    >
      {!ready ? null : unlimited ? (
        <span className="font-medium text-white">Unlimited</span>
      ) : out ? (
        <span className="font-medium text-white">Out of hours</span>
      ) : onCredits ? (
        <>
          <span className="font-medium text-white">
            {formatHoursShort(credits)}h
          </span>{" "}
          {word}
        </>
      ) : (
        <>
          <span className="font-medium text-white">
            {formatHoursShort(withExtra ? total : ready.remainingSeconds)}h
          </span>{" "}
          left
        </>
      )}
    </PillFrame>
  );
}

/** A team's empty allowance, and when it comes back. */
function outOfHoursDetail(
  hours: PillHours,
  teamHours: boolean,
  resetsOn: string | null,
): string {
  const cap = formatHoursShort(hours.capSeconds);
  const unit = cap === "1" ? "video hour" : "video hours";
  const used = teamHours
    ? `Your team has used its ${cap} ${unit} this month.`
    : `You've used your ${cap} ${unit} this month.`;
  return resetsOn ? `${used} They reset on ${resetsOn}.` : used;
}

/**
 * The active workspace's hours left: `"loading"` until the first answer for
 * this workspace lands, then the figure, or `null` when the read failed.
 *
 * Loading happens once per workspace. A navigation re-reads behind the figure
 * already showing, and a re-read that fails keeps it, so the pill neither
 * flickers on every page nor drops a good number for a bad request.
 *
 * A navigation re-reads only when the figure is older than `REREAD_AFTER_MS`:
 * every read is a billed function run, and someone clicking through the
 * dashboard was making one per page for a number that had not moved. A new
 * workspace, a plan change and bought hours still read at once.
 */
const REREAD_AFTER_MS = 120_000;

function useHoursLeft(): HoursLeft | "loading" | null {
  const { active } = useWorkspace();
  const pathname = usePathname();
  const [read, setRead] = useState<{
    workspaceId: string;
    hours: HoursLeft | null;
  } | null>(null);

  // Extra hours change nothing on the workspace, so a purchase says so itself.
  const [bought, setBought] = useState(0);
  useEffect(() => onHoursBought(() => setBought((n) => n + 1)), []);

  /** The layout's read for this page load, and the one already used. */
  const initial = useServerHoursLeft();
  const consumed = useRef<Promise<HoursLeft | null> | null>(null);

  /** What the last good read was for, and when it landed. */
  const fresh = useRef<{ key: string; at: number } | null>(null);
  const readKey = [
    active.id,
    active.plan,
    active.planPeriod,
    active.planPeriodStart,
    active.planPeriodEnd,
    active.planStatus,
    bought,
  ].join("|");

  useEffect(() => {
    const workspaceId = active.id;
    const last = fresh.current;
    if (
      last &&
      last.key === readKey &&
      Date.now() - last.at < REREAD_AFTER_MS
    ) {
      // Only the page changed, and the figure is recent: keep it. A read the
      // layout sent meanwhile (a `router.refresh()`) is spent here, unused:
      // by the time one is next due it is as old as this moment, and taking
      // it then would show hours an upload has since used.
      consumed.current = initial;
      return;
    }
    // A read is starting: nothing is fresh until it lands. Otherwise a failed
    // read for another workspace would leave this one's old stamp standing,
    // and coming back would skip the read with no figure to show.
    fresh.current = null;
    const controller = new AbortController();
    const fail = () =>
      setRead((prev) =>
        prev?.workspaceId === workspaceId ? prev : { workspaceId, hours: null },
      );

    const viaRoute = (): Promise<HoursLeft | null> =>
      fetch("/api/splitstep/hours-left", {
        signal: controller.signal,
        cache: "no-store",
      }).then((response) => (response.ok ? response.json() : null));
    // The first read of a page load is the one the layout already started.
    // Used once: a later read is for a figure that may have moved. Not after
    // a purchase, which the layout's read may have been too early to see.
    const fromServer =
      initial && consumed.current !== initial && bought === 0 ? initial : null;
    // Wrapped by hand: a promise that crossed from a Server Component is
    // React's own thenable, whose `then` returns nothing to chain on, and
    // `Promise.resolve()` hands it back as it is.
    const answer = fromServer
      ? new Promise<HoursLeft | null>((resolve, reject) =>
          fromServer.then(resolve, reject),
        ).then((body) => {
          consumed.current = fromServer;
          // Failed on the server, or for a workspace since left: ask again.
          return body?.workspaceId === workspaceId ? body : viaRoute();
        })
      : viaRoute();

    answer
      .then((body) => {
        // A newer read took over: that one answers instead.
        if (controller.signal.aborted) return;
        // An answer for another workspace (the server's cookie moved under
        // us) is not this one's.
        if (body?.workspaceId === workspaceId) {
          fresh.current = { key: readKey, at: Date.now() };
          setRead({ workspaceId, hours: body });
        } else {
          fail();
        }
      })
      .catch(() => {
        // Aborted by a newer read: that one answers instead.
        if (!controller.signal.aborted) fail();
      });
    return () => controller.abort();
  }, [
    active.id,
    active.plan,
    active.planPeriod,
    active.planPeriodStart,
    active.planPeriodEnd,
    active.planStatus,
    bought,
    pathname,
    readKey,
    initial,
  ]);

  return read?.workspaceId === active.id ? read.hours : "loading";
}
