/**
 * Admin › Pilots › Schools: the row's shape and the rules the list reads it
 * by. Client-safe and pure, so the table, the dialogs and `/design/pilots`
 * share one answer. Every day here is a `YYYY-MM-DD` UTC day.
 */
import { shortDay } from "@/lib/billing/plan-copy";
import { PILOT_LATEST_END, PLANS_BEGIN } from "@/lib/billing/plans";
import { getMonthlyCapHours } from "@/lib/services/splitstep/config";

/** What a school gets when its own hours are left empty, and the most it can. */
export const SCHOOL_PILOT_MAX_HOURS = getMonthlyCapHours("program");

/** The first day a school's own hours apply; before it every pilot has 75. */
export const SCHOOL_PILOT_HOURS_FROM = PLANS_BEGIN;

const ENDING_WITHIN_DAYS = 14;
const QUIET_AFTER_DAYS = 30;

export interface SchoolPilotRow {
  programId: string;
  schoolName: string;
  /** "Men's", "Women's", "Co-ed". */
  squad: string;
  crestUrl: string | null;
  /** This month, in seconds. */
  usedSeconds: number;
  capSeconds: number;
  /** The school's own hours a month; null means 75. */
  pilotHours: number | null;
  /** The day an admin put the school on the pilot; null when not recorded. */
  startedOn: string | null;
  /** The last day of the pilot, inclusive. */
  endsOn: string;
  /** Ended by hand before its last day. */
  ended: boolean;
  /** Admin only: the last day the vendor covers the school. */
  freeUntil: string | null;
  lastUploadOn: string | null;
  /** Admin only. */
  note: string;
}

/** A row's team as a sentence names it: "Harbor College, Men's". */
export function pilotTeamName(team: {
  schoolName: string;
  squad: string;
}): string {
  return team.squad ? `${team.schoolName}, ${team.squad}` : team.schoolName;
}

export type SchoolPilotStatus = "ending" | "quiet" | "active" | "ended";

export function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  );
}

function plusDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

export function schoolPilotStatus(
  row: SchoolPilotRow,
  today: string,
): SchoolPilotStatus {
  if (row.ended || row.endsOn < today) return "ended";
  if (daysBetween(today, row.endsOn) <= ENDING_WITHIN_DAYS) return "ending";
  // A team that has never uploaded gets its 30 days from the pilot's start.
  const quietSince = row.lastUploadOn ?? row.startedOn;
  return !quietSince || daysBetween(quietSince, today) > QUIET_AFTER_DAYS
    ? "quiet"
    : "active";
}

export function schoolPilotStatusLabel(
  row: SchoolPilotRow,
  today: string,
): string {
  switch (schoolPilotStatus(row, today)) {
    case "ended":
      return "Ended";
    case "quiet":
      return "No uploads in 30 days";
    case "active":
      return "Active";
    case "ending": {
      const days = daysBetween(today, row.endsOn);
      if (days === 0) return "Ends today";
      return `Ends in ${days} ${days === 1 ? "day" : "days"}`;
    }
  }
}

/** Days the pilot runs after the vendor stops covering it; 0 when none. */
export function daysPastFree(endsOn: string, freeUntil: string | null): number {
  return freeUntil ? Math.max(0, daysBetween(freeUntil, endsOn)) : 0;
}

/** "Runs 61 days past this. SplitStep may bill you from Apr 1." */
export function pastFreeWarning(
  endsOn: string,
  freeUntil: string | null,
): string | null {
  const days = daysPastFree(endsOn, freeUntil);
  if (!freeUntil || days === 0) return null;
  return `Runs ${days} ${days === 1 ? "day" : "days"} past this. SplitStep may bill you from ${shortDay(plusDays(freeUntil, 1))}.`;
}

/** Whether a running pilot goes on past its free-until date. */
function overruns(row: SchoolPilotRow, today: string): boolean {
  return (
    schoolPilotStatus(row, today) !== "ended" &&
    daysPastFree(row.endsOn, row.freeUntil) > 0
  );
}

/**
 * What needs attention first: the pilots about to end, soonest first; then
 * the ones running past their free-until date, most hours used first; then
 * the quiet, the active and the ended.
 */
export function sortSchoolPilots(
  rows: readonly SchoolPilotRow[],
  today: string,
): SchoolPilotRow[] {
  const rank = (row: SchoolPilotRow): number => {
    const status = schoolPilotStatus(row, today);
    if (status === "ending") return 0;
    if (status === "ended") return 4;
    if (overruns(row, today)) return 1;
    return status === "quiet" ? 2 : 3;
  };
  return [...rows].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (rank(a) === 0 ? a.endsOn.localeCompare(b.endsOn) : 0) ||
      b.usedSeconds - a.usedSeconds ||
      a.schoolName.localeCompare(b.schoolName),
  );
}

/**
 * What needs a look: "2 end within 14 days · 3 run past free until". Null when
 * nothing does; the tab already carries the count.
 */
export function schoolPilotsLede(
  rows: readonly SchoolPilotRow[],
  today: string,
): string | null {
  const running = rows.filter(
    (row) => schoolPilotStatus(row, today) !== "ended",
  );
  const ending = running.filter(
    (row) => schoolPilotStatus(row, today) === "ending",
  ).length;
  const past = running.filter((row) => overruns(row, today)).length;
  const parts = [
    ending > 0
      ? `${ending} ${ending === 1 ? "ends" : "end"} within 14 days`
      : null,
    past > 0 ? `${past} ${past === 1 ? "runs" : "run"} past free until` : null,
  ].filter((part) => part !== null);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * The hours a school moves to in January, while that is still ahead; null when
 * it keeps the 75 it has now, or the pilot is over by then.
 */
export function hoursInJanuary(
  row: SchoolPilotRow,
  today: string,
): number | null {
  if (today >= SCHOOL_PILOT_HOURS_FROM) return null;
  if (row.ended || row.endsOn < SCHOOL_PILOT_HOURS_FROM) return null;
  return row.pilotHours === SCHOOL_PILOT_MAX_HOURS ? null : row.pilotHours;
}

export type ParsedPilotHours =
  { ok: true; hours: number | null } | { ok: false; error: string };

/** A whole number from 1 to 75; empty means 75. */
export function parsePilotHours(raw: string): ParsedPilotHours {
  const text = raw.trim();
  if (text === "") return { ok: true, hours: null };
  const hours = Number(text);
  if (!/^\d+$/.test(text) || hours < 1 || hours > SCHOOL_PILOT_MAX_HOURS) {
    return {
      ok: false,
      error: `Enter a whole number from 1 to ${SCHOOL_PILOT_MAX_HOURS}.`,
    };
  }
  return { ok: true, hours };
}

/** The dialog's presets, minus any that has passed. */
export function pilotEndPresets(today: string): string[] {
  return ["2027-03-31", PILOT_LATEST_END].filter((day) => day >= today);
}
