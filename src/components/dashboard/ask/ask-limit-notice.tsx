import { SUPPORT_EMAIL } from "@/lib/constants";
import { formatMatchDayShort, matchDay } from "@/lib/data/match-day";
import { advButton } from "@/lib/ui/adv-button";
import type { AskQuotaView } from "./ask-composer";

/**
 * Whether running out is this notice's to say: a team's spent pool, or a paid
 * plan at its fair use. A Free account's twenty say it themselves, in the
 * meter and the composer's count.
 */
export function showsAskLimitNotice(
  quota: AskQuotaView | null,
): quota is AskQuotaView {
  return (
    quota !== null &&
    quota.limitReached &&
    (quota.payer === "team" || quota.cap === null)
  );
}

/**
 * Over the composer once the month is spent: what ran out, when it comes
 * back, and the one way to get more. Neutral, not a red error: nothing went
 * wrong. "Contact us", never a paywall (pricing decision 9).
 */
export function AskLimitNotice({ quota }: { quota: AskQuotaView }) {
  const day = matchDay(quota.resetsOn);
  const back = day ? formatMatchDayShort(day) : "the 1st";
  const team = quota.payer === "team" && quota.cap !== null;
  return (
    <section
      role="status"
      data-ask-limit-notice=""
      className="flex flex-wrap items-center gap-4 rounded-[var(--radius-element)] border border-[var(--border-field)] bg-[var(--surface-page)] px-4 py-3.5"
    >
      <div className="flex min-w-[280px] flex-1 flex-col gap-0.5">
        <p className="text-[13px] font-medium text-[var(--ink-900)]">
          {team && quota.cap !== null
            ? `Your team has used this month’s ${quota.cap.toLocaleString("en-US")} questions`
            : "You’ve reached this month’s fair-use limit"}
        </p>
        <p className="text-body-sm">
          {team
            ? `They come back on ${back}. Need more this month?`
            : `Ask comes back on ${back}. Need more this month?`}
        </p>
      </div>
      <a
        href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("More Ask questions")}`}
        className={advButton("primary", "sm")}
      >
        Contact us
      </a>
    </section>
  );
}
