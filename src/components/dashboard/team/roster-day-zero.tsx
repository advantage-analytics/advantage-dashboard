"use client";

import {
  TABLE_CARD_PAD,
  TABLE_HEADER_PAD,
} from "@/components/dashboard/shared/table-header";
import { cn } from "@/lib/utils";
import { DayZeroOffer } from "@/components/dashboard/home/day-zero-offer";
import {
  DayZeroShape,
  GhostRule,
} from "@/components/dashboard/home/day-zero-shape";
import {
  RosterHeaderButtons,
  RosterHeaderButtonsPending,
} from "./roster-header-buttons";
import { COL, ROSTER_COLUMNS, ROSTER_MIN_WIDTH, ROW } from "./roster-table";
import type { ManagedPlayer } from "./invite-target-picker";
import type {
  FormerPlayer,
  RosterMember,
  SeatUsage,
} from "@/lib/data/team-roster-server";
import type { TeamJoinLink } from "@/lib/data/team-settings-server";

/**
 * Roster before the program has a player on it.
 *
 * A real state, not a hypothetical: a program is created by its owner, the
 * owner is staff, and staff are not rows in this table (`roster/page.tsx` →
 * "the table is players only"). So every program has this screen on its first
 * day, and until this file it got the bare header row over nothing — an empty
 * state by omission, which reads as a page that failed to load.
 *
 * The composition is Matches' (`matches/matches-day-zero.tsx`, SKILL.md →
 * Table page states): the offer, centred, over the page's own anatomy at 0.32
 * and `inert` — the table card with its five column labels over five ghost
 * rows. No title row and no footer, because the offer carries the page's one
 * primary; the program's name is on the rail's workspace row, which is the
 * reason the populated page already keeps it out of its summary.
 *
 * ── The buttons are the page's own ──────────────────────────────────────────
 * `RosterHeaderButtons`, not a copy of it. Add player and Invite open dialogs
 * rather than navigating, so a hand-rolled pair here would be two buttons that
 * do nothing — and the weights are already argued where that component lives
 * (Add player creates the row now, so it is blue; Invite waits on somebody
 * else, so it is not). It sits ghost-then-primary where the offer's own pair
 * runs primary-then-ghost; that is `Tb4c`'s order and it stays, because the
 * populated page puts them in that order two inches away.
 *
 * A player sees the same shape with no pair. The roster is not theirs to fill
 * and a button that refuses on click is worse than no button.
 */

/** The five columns in the real table's own order. */
const ROW_RULES: readonly ({
  col: string;
} & React.ComponentProps<typeof GhostRule>)[] = [
  { col: COL.spot, width: "10px" }, // # — a line number's footprint
  { col: COL.player, width: "58%", tone: "200", shape: "tall" }, // Player — the name
  { col: COL.record, width: "70%" }, // Record
  { col: COL.form, width: "76%" }, // Form
  { col: COL.last, width: "62%" }, // Last match
];

/**
 * Eight rows where the shared ladder (`GHOST_OPACITY`) has five. A squad is
 * six singles lines and a bench, so five rows stopped the card halfway down
 * the page and read as a short list rather than a roster. Same start and the
 * same kind of falloff, run further — and never to zero.
 */
const ROSTER_GHOST_OPACITY = [
  1, 0.85, 0.7, 0.58, 0.46, 0.36, 0.28, 0.2,
] as const;

function GhostRow({ opacity }: { opacity: number }) {
  return (
    <div className={`${ROW} h-[52px]`} style={{ opacity }} aria-hidden="true">
      {ROW_RULES.map((rule, i) => (
        <span key={i} className={`${rule.col} flex items-center`}>
          <GhostRule {...rule} />
        </span>
      ))}
    </div>
  );
}

export interface RosterDayZeroButtons {
  managedPlayers: ManagedPlayer[];
  seats: SeatUsage;
  /** Day zero has no invitations by definition; the page passes `[]`. */
  openInviteEmails: readonly string[];
  roster: RosterMember[];
  playersCanUpload: boolean;
  /** Forwarded to `RosterHeaderButtons` — see its own doc comment. */
  former: FormerPlayer[];
  /** Forwarded to `RosterHeaderButtons` — see its own doc comment. */
  joinLink: TeamJoinLink | null;
}

export function RosterDayZero({
  canManage,
  buttons,
}: {
  canManage: boolean;
  /**
   * What `RosterHeaderButtons` opens its dialogs with. Null while the page is
   * still loading — the route fallback draws this screen before the seat count
   * is known, so the pair renders disabled in place (the same pair the roster
   * skeleton has always drawn) until the page replaces it with live buttons.
   */
  buttons: RosterDayZeroButtons | null;
}) {
  return (
    <div className="flex flex-1 flex-col gap-4">
      <DayZeroOffer
        headline="Every player on the program starts here."
        headlineMeasure="30ch"
        actions={
          !canManage ? null : buttons ? (
            <RosterHeaderButtons {...buttons} />
          ) : (
            <RosterHeaderButtonsPending />
          )
        }
        conditions={
          canManage
            ? "Add player creates the row now and needs no account. An invitation sends email and lets them sign in. Either way the player takes one seat."
            : "Your coaching staff manage who is on the program and who can send video."
        }
      />

      <DayZeroShape description="Once the program has players this page lists each one with their line number, record, recent form and last match. Nothing below is real data yet.">
        {/* `RosterTable`'s own card, holding nothing: the same 768px intrinsic
            width, the same 24px sides, and no hairline under the header or
            between the rows. */}
        <div className="surface-card">
          <div className={`${ROSTER_MIN_WIDTH} ${TABLE_CARD_PAD}`}>
            {/* The labels are the payload — # · Player · Record · Form · Last
                match says what a squad becomes, with no figure invented. They
                come from the real header by import, so a renamed column cannot
                leave the ghost saying the old word. Set lineup does not ride
                this header: it needs two players to have anything to order. */}
            <div className={`${ROW} ${TABLE_HEADER_PAD}`}>
              {ROSTER_COLUMNS.map((column) => (
                <span
                  key={column.label}
                  /* `cn`, not a template literal: the class sorter trims the
                     space out of a conditional fragment, which welded this
                     into "eyebrow-smtext-center" and left the "#" unstyled. */
                  className={cn(
                    column.col,
                    "eyebrow-sm",
                    column.center && "text-center",
                  )}
                >
                  {column.label}
                </span>
              ))}
            </div>
            {ROSTER_GHOST_OPACITY.map((opacity) => (
              <GhostRow key={opacity} opacity={opacity} />
            ))}
          </div>
        </div>
      </DayZeroShape>
    </div>
  );
}

/**
 * `RosterDayZero` in `RosterView`'s own frame, minus the title row and the
 * footer: the offer carries the page's one primary. Shared by the page and the
 * loading fallbacks, so an empty program sees this from the first paint.
 */
export function RosterDayZeroPage(props: Parameters<typeof RosterDayZero>[0]) {
  return (
    <div className="flex w-full flex-1 bg-[var(--surface-card)]">
      <div className="flex min-w-0 flex-1 flex-col px-8 pt-5 pb-8 xl:px-14">
        <RosterDayZero {...props} />
      </div>
    </div>
  );
}
