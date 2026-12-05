import {
  formatHoursLong,
  isUnlimitedCap,
  usageFraction,
} from "@/lib/data/usage-format";
import { formatPilotEnd } from "@/lib/services/splitstep/config";
import {
  formatHoursCap,
  formatHoursTenths,
  formatAllowanceSpan,
} from "./utils";

/**
 * The monthly allowance, in the footer beside the primary action.
 *
 * Cancel · divider · 3px bar in `--viz-you-mid` with the mono readout. It
 * appears only where hours are spent and states the cost of the file in hand:
 * before a file it is the allowance you have, after one it is what this video
 * spends out of it — the pending hours drawn as a lighter `--viz-you-light`
 * segment after the used ones. Advisory — `reserve_processing_quota()` is the
 * authority and refuses at submit time.
 *
 * A window that costs more than is left turns the pending segment and the
 * readout `--error` and says how far over it is, because "0.2 of 8.0 h left
 * after" is arithmetic the reader has to do to discover the number is
 * negative — and it never is, since the remainder is clamped at zero. The
 * tone is an inline `style` on both: the DS type classes are unlayered and
 * outrank a Tailwind colour utility.
 */
export function FooterMeter({
  remainingSeconds,
  capSeconds,
  selectedSeconds,
  suffix,
  creditSeconds = 0,
  creditWord = "credits",
  freeWord = "free",
  pilotNote = true,
}: {
  remainingSeconds: number;
  capSeconds: number;
  selectedSeconds?: number;
  /**
   * "resets on the 1st" for a personal allowance, "team hours" for a
   * program's; from January 1, 2027 the plan's own closing words.
   */
  suffix: string;
  /**
   * Credits behind the free hours, for the idle readout only: with any, the
   * figure is the TOTAL and the split follows it, so a player given hours on
   * top of the free 2 does not read the free figure as all they have. The
   * bar still measures the free allowance. A priced video keeps its own
   * readouts (`SplitReadout` for the spill into credits).
   */
  creditSeconds?: number;
  /** "added" when every credit lot was granted, else "credits"; "extra" on a plan. */
  creditWord?: "added" | "credits" | "extra";
  /** What the allowance's own hours are called in the split: "free", or "plan". */
  freeWord?: string;
  /**
   * Close the idle readout with the beta's end date. True while the beta's
   * free hours are what the bar measures; false for a plan's hours, where
   * `suffix` closes it instead — a personal plan's reset day, a season's end
   * ("Spring, ends May 31") or a pilot team's own end date.
   */
  pilotNote?: boolean;
}) {
  const tail = pilotNote ? ` · Pilot ends ${formatPilotEnd()}` : "";
  const priced = selectedSeconds !== undefined && selectedSeconds > 0;
  // An admin's personal workspace: no cap, so no bar — just what it spends.
  if (isUnlimitedCap(capSeconds)) {
    return (
      <span className="ml-3 inline-flex items-center gap-2.5 border-l border-[var(--border-medium)] pl-4">
        <span className="mono tabular text-[11px] whitespace-nowrap text-[var(--ink-600)]">
          {priced
            ? `Spends ${formatHoursTenths(selectedSeconds)} h · Unlimited hours`
            : "Unlimited hours"}
        </span>
      </span>
    );
  }
  const usedSeconds = Math.max(0, capSeconds - remainingSeconds);
  const usedFraction = usageFraction(usedSeconds, capSeconds);
  // The bar draws what will have been spent once the match is saved, so a
  // priced video moves it before the job does — as its own segment, so the
  // cost can be told from the balance.
  const pendingFraction = priced
    ? Math.max(
        0,
        usageFraction(usedSeconds + selectedSeconds, capSeconds) - usedFraction,
      )
    : 0;
  const cap = formatHoursCap(capSeconds);
  // Strictly over, matching `quotaRefusal()` — a window that exactly consumes
  // what is left is allowed, so it is not drawn as a refusal.
  const over = priced && selectedSeconds > remainingSeconds;
  const overSeconds = over ? selectedSeconds - remainingSeconds : 0;

  return (
    <span className="ml-3 inline-flex items-center gap-2.5 border-l border-[var(--border-medium)] pl-4">
      <span
        role="img"
        aria-label={
          priced
            ? `${formatHoursTenths(usedSeconds)} of ${cap} hours used, ${formatHoursTenths(selectedSeconds)} pending${
                over
                  ? ` — over the allowance by ${formatAllowanceSpan(overSeconds, true)}`
                  : ""
              }`
            : `${formatHoursTenths(usedSeconds)} of ${cap} hours used`
        }
        className="inline-flex h-[3px] w-14 shrink-0 overflow-hidden rounded-[2px] bg-[var(--ink-100)]"
      >
        <span
          className="h-full shrink-0 bg-[var(--viz-you-mid)] transition-[width] duration-[var(--duration-enter)] ease-[var(--ease-chart)]"
          style={{ width: `${usedFraction * 100}%` }}
        />
        <span
          className="h-full shrink-0 bg-[var(--viz-you-light)] transition-[width] duration-[var(--duration-enter)] ease-[var(--ease-chart)]"
          style={{
            width: `${pendingFraction * 100}%`,
            ...(over && { backgroundColor: "var(--error)" }),
          }}
        />
      </span>
      <span
        className="mono tabular text-[11px] whitespace-nowrap text-[var(--ink-600)]"
        style={over ? { color: "var(--error)" } : undefined}
      >
        {over
          ? `Spends ${formatHoursTenths(selectedSeconds)} h · Over by ${formatAllowanceSpan(overSeconds)}`
          : priced
            ? `Spends ${formatHoursTenths(selectedSeconds)} h · ${formatHoursTenths(
                Math.max(0, remainingSeconds - selectedSeconds),
              )} of ${cap} h left after`
            : creditSeconds > 0
              ? `${formatHoursTenths(remainingSeconds + creditSeconds)} h left · ${formatHoursTenths(remainingSeconds)} ${freeWord} + ${formatHoursTenths(creditSeconds)} ${creditWord}${pilotNote ? tail : ` · ${suffix}`}`
              : `${formatHoursTenths(remainingSeconds)} of ${cap} h left · ${suffix}${tail}`}
      </span>
    </span>
  );
}

/**
 * The footer once a video spills past the free hours into credits (frame B2
 * in the Credit Packs Mockups (docs/plans/2027-player-pricing.md)): still a plain readout, saying the split. The bar is
 * the video itself — the free part, then the credit part.
 */
export function SplitReadout({
  freeSeconds,
  creditSeconds,
  freeWord = "free",
  creditWord = "credits",
}: {
  freeSeconds: number;
  creditSeconds: number;
  /** "free" for the beta's hours, "plan" for a plan's. */
  freeWord?: string;
  /** "credits" for the beta's packs, "extra" for extra hours. */
  creditWord?: string;
}) {
  const total = freeSeconds + creditSeconds;
  const freeShare = total > 0 ? (freeSeconds / total) * 100 : 0;
  return (
    <span className="ml-3 inline-flex items-center gap-2.5 border-l border-[var(--border-medium)] pl-4">
      <span
        role="img"
        aria-label={`Spends ${formatHoursLong(total)}: ${formatHoursLong(freeSeconds)} of ${freeWord} hours and ${formatHoursLong(creditSeconds)} of ${creditWord === "extra" ? "extra hours" : creditWord}`}
        className="inline-flex h-[3px] w-14 shrink-0 overflow-hidden rounded-[2px] bg-[var(--ink-100)]"
      >
        <span
          className="h-full shrink-0 bg-[var(--viz-you-light)]"
          style={{ width: `${freeShare}%` }}
        />
        <span
          className="h-full shrink-0 bg-[var(--viz-you-mid)]"
          style={{ width: `${100 - freeShare}%` }}
        />
      </span>
      <span className="mono tabular text-[11px] whitespace-nowrap text-[var(--ink-600)]">
        Spends {formatHoursLong(total)} · {formatHoursLong(freeSeconds)}{" "}
        {freeWord} + {formatHoursLong(creditSeconds)} {creditWord}
      </span>
    </span>
  );
}

/**
 * The footer with no bar to draw — a Free player with no plan hours, where
 * the readout is the balance and the plan ("0h · Free plan"). Same divider
 * and mono line as the meter, so the footer keeps its shape.
 */
export function PlainReadout({ children }: { children: React.ReactNode }) {
  return (
    <span className="ml-3 inline-flex items-center gap-2.5 border-l border-[var(--border-medium)] pl-4">
      <span className="mono tabular text-[11px] whitespace-nowrap text-[var(--ink-600)]">
        {children}
      </span>
    </span>
  );
}
