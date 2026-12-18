"use client";

import {
  seasonInsightVoice,
  type SeasonInsightSubject,
} from "@/lib/data/insight-voice";
import { InsightMark } from "@/components/dashboard/matches/match-detail/insight-mark";
import { INSIGHT_SURFACE } from "@/components/dashboard/matches/match-detail/report-insight-card";

/**
 * Why there is no summary to show. Two causes, two sentences — the
 * widget-states rule that each cause gets its own copy:
 *
 * - `unwritten` — nothing of theirs is analyzed yet, so none could have been
 *   written. The page draws this directly in place of the card.
 * - `unavailable` — matches are analyzed, but the claim did not arrive (the
 *   route refused, the stream failed, or it had nothing to say). The card
 *   settles to this; the season's figures still stand in the cards below.
 */
export type ProfileInsightEmptyReason = "unwritten" | "unavailable";

/**
 * The insight card slot at the top of the profile's Statistics tab, with no
 * season summary to show — the match report's `InsightEmpty`
 * (`report-insight-card.tsx`) in season words: the same surface
 * (`INSIGHT_SURFACE`), the claim and evidence slots in the quiet inks, the
 * engine credit foot with `InsightMark`. No toggle, no link, no figure and no
 * invented sentence a screen reader could read out as a finding: it is a
 * status, and says so.
 *
 * On the reader's own Statistics tab (`subject="self"`, the player voice of
 * `seasonInsightVoice`) the two sentences speak to them: "your season", "a
 * match of yours". On the team Statistics page (`subject="team"`) they are
 * about the program, in the observer voice: "the team's season", "a team
 * match" — never "your team", since one text serves everybody in it.
 * Everywhere else they name the player, and `firstName` is read.
 *
 * A `"use client"` module because `INSIGHT_SURFACE` lives in one: a Server
 * Component that imported the constant would get a client reference, not
 * the class string.
 */
export function ProfileInsightEmpty({
  firstName,
  reason = "unwritten",
  subject = "player",
}: {
  /** The player's given name. Unread for `"self"` and `"team"`. */
  firstName: string;
  reason?: ProfileInsightEmptyReason;
  /**
   * Who the missing summary is about; `"self"` addresses the reader, `"team"`
   * is the active program.
   */
  subject?: SeasonInsightSubject;
}) {
  const unwritten = reason === "unwritten";
  const toReader = seasonInsightVoice(subject) === "player";
  const team = subject === "team";
  return (
    <section
      aria-label="Advantage Intelligence summary"
      role="status"
      data-testid="insight-empty"
      data-reason={reason}
      className={INSIGHT_SURFACE}
    >
      <div className="flex flex-col gap-2 p-[16px_20px_12px]">
        <p
          className="text-body [text-wrap:pretty]"
          style={{ color: "var(--ink-700)", fontWeight: 500 }}
        >
          No Advantage Intelligence summary for{" "}
          {toReader ? (
            "your"
          ) : team ? (
            <>the team&apos;s</>
          ) : (
            <>{firstName}&apos;s</>
          )}{" "}
          season {unwritten ? "yet" : "right now"}.
        </p>
        <p className="text-[11px] leading-[1.6] [text-wrap:pretty] text-[var(--ink-600)]">
          {unwritten
            ? team
              ? "One is written once a team match is analysed."
              : `One is written once a match of ${toReader ? "yours" : "theirs"} is analysed.`
            : "It couldn't be written just now. The figures below still stand; reload to try again."}
        </p>
        <div className="mt-1 flex h-6 items-center gap-[7px] border-t border-[var(--border-hairline)] pt-2.5">
          <InsightMark />
          <span className="text-micro">Advantage Intelligence</span>
        </div>
      </div>
    </section>
  );
}
