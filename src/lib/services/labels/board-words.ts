/**
 * The words on the two label boards: a card's state, what is left on it, and
 * the line under each board's title. Pure, so the page (server), the boards
 * (client) and their specs share one answer.
 */

import type {
  AdminLabelBoard,
  AdminLabelBoardRow,
  LabellerSessionRow,
} from "@/lib/data/label-queue-server";
import type { FlagCounts } from "./job-groups";
import { agoText, DAY_MS, isOverdue } from "./queue";

/** Video length in hours, as both boards print it: "1.30". */
export function hours(seconds: number): string {
  return (seconds / 3600).toFixed(2);
}

export function matchesWord(n: number): string {
  return n === 1 ? "1 match" : `${n} matches`;
}

/** A card's state first, then its detail: "Published" · "6 h ago". */
export interface CardWords {
  state: string;
  detail: string;
}

/**
 * "no work in N days" once the holder's newest work beat is a day old or
 * more; null with no beat at all, or a recent one.
 */
export function noWorkText(
  lastBeatAt: string | null,
  now: number,
): string | null {
  if (!lastBeatAt) return null;
  const days = Math.floor((now - Date.parse(lastBeatAt)) / DAY_MS);
  if (!(days >= 1)) return null;
  return days === 1 ? "no work in 1 day" : `no work in ${days} days`;
}

/** What is left, amber apart from grey: "3 to fix · 11 worth a look". */
export function leftText(
  open: FlagCounts | null | undefined,
  /** Only what must be fixed, where the state's own words need the room. */
  short = false,
): string {
  if (!open) return "";
  return [
    open.amber > 0 ? `${open.amber} to fix` : null,
    open.grey > 0 && !short ? `${open.grey} worth a look` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** What is left on an open match that has been opened. */
function openWords(open: FlagCounts): CardWords {
  return open.amber === 0
    ? { state: "Ready to publish", detail: leftText(open) }
    : { state: leftText(open), detail: "" };
}

/** An admin card's words. The most telling fact leads. */
export function adminCardWords(
  row: Pick<
    AdminLabelBoardRow,
    | "sessionId"
    | "labellerId"
    | "publishedAt"
    | "submittedAt"
    | "sentBack"
    | "lastBeatAt"
    | "assignedAt"
    | "open"
  >,
  now: number,
): CardWords {
  const open = row.open ?? null;
  if (row.publishedAt) {
    return { state: "Published", detail: agoText(row.publishedAt, now) };
  }
  if (row.submittedAt) {
    return { state: "Handed in", detail: agoText(row.submittedAt, now) };
  }
  if (row.sentBack) {
    return {
      state: `Sent back ${agoText(row.sentBack.at, now)}`,
      detail: leftText(open),
    };
  }
  if (!row.labellerId) {
    return row.sessionId && open
      ? { state: "Started, nobody on it", detail: leftText(open, true) }
      : { state: "Not started", detail: "" };
  }
  const quiet = noWorkText(row.lastBeatAt, now);
  if (quiet) {
    return {
      state: quiet[0].toUpperCase() + quiet.slice(1),
      detail: leftText(open, true),
    };
  }
  if (!open) {
    return {
      state: "Not opened yet",
      detail: row.assignedAt ? `assigned ${agoText(row.assignedAt, now)}` : "",
    };
  }
  return openWords(open);
}

/** The labeller's own match: its state, and the one button's words. */
export function mineWords(
  row: Pick<LabellerSessionRow, "sentBack" | "open" | "given">,
  now: number,
): CardWords & { button: string } {
  const open = row.open ?? null;
  if (row.sentBack) {
    return {
      state: `Sent back ${agoText(row.sentBack.at, now)}`,
      detail: leftText(open),
      button: "Fix and publish again",
    };
  }
  if (!open) {
    return {
      state: "Not started",
      detail: row.given ? "an admin gave you this one" : "",
      button: "Start labelling",
    };
  }
  return {
    ...openWords(open),
    button: open.amber === 0 ? "Open and publish" : "Continue labelling",
  };
}

export const NOTHING_NEEDS_YOU = "Nothing needs you right now.";

/** The admin board's lede: only what waits on the admin, most urgent first. */
export function adminLede(board: AdminLabelBoard, now: number): string {
  const count = (n: number, one: string, many: string) =>
    n === 0 ? null : n === 1 ? one : `${n} ${many}`;
  const quiet = board.inProgress
    .map((row) => noWorkText(row.lastBeatAt, now))
    .filter((text) => text !== null);
  return (
    [
      count(
        board.toCheck.length,
        "1 published match to check.",
        "published matches to check.",
      ),
      count(
        board.todo.filter((row) => isOverdue(row.dueAt, now)).length,
        "1 match is overdue with nobody on it.",
        "matches are overdue with nobody on them.",
      ),
      count(
        quiet.length,
        `1 has had ${quiet[0]}.`,
        "have had no work for a day or more.",
      ),
    ]
      .filter(Boolean)
      .join(" ") || NOTHING_NEEDS_YOU
  );
}

/** The labeller board's lede: what is late, and that they can take it. */
export function labellerLede(
  todo: readonly { dueAt: string }[],
  now: number,
  /** They hold nothing, so the next press is a claim. */
  canClaim: boolean,
): string {
  const overdue = todo.filter((row) => isOverdue(row.dueAt, now)).length;
  return [
    overdue === 0
      ? null
      : overdue === 1
        ? "1 is overdue."
        : `${overdue} are overdue.`,
    canClaim && todo.length > 0 ? "Claim one to start." : null,
  ]
    .filter(Boolean)
    .join(" ");
}

/** What a labeller holds now, for the Assign menu. */
export interface LabellerLoad {
  matches: number;
  /** "Free", "2 matches · 2.20 h", "1 match · no work in 3 days". */
  text: string;
}

export const FREE: LabellerLoad = { matches: 0, text: "Free" };

/** Each labeller's open matches, by their id. Someone absent has none. */
export function labellerLoads(
  board: Pick<AdminLabelBoard, "inProgress">,
  now: number,
): Map<string, LabellerLoad> {
  const held = new Map<string, AdminLabelBoardRow[]>();
  for (const row of board.inProgress) {
    if (!row.labellerId) continue;
    held.set(row.labellerId, [...(held.get(row.labellerId) ?? []), row]);
  }
  return new Map(
    [...held].map(([id, rows]) => {
      const seconds = rows.reduce((sum, row) => sum + row.videoSeconds, 0);
      const quiet =
        rows.length === 1 ? noWorkText(rows[0].lastBeatAt, now) : null;
      return [
        id,
        {
          matches: rows.length,
          text: `${matchesWord(rows.length)} · ${quiet ?? `${hours(seconds)} h`}`,
        },
      ];
    }),
  );
}
