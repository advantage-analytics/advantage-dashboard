/**
 * A workspace's own call on an error, forced or unforced: the rules, with no
 * client in them (`point-error-tags.ts` reads and writes).
 *
 * The tag sits beside Advantage's call and never over it. No statistic reads
 * it; it changes what the point's row and menu say, and who is named for it.
 * `20261222140000_point_error_tags.sql` enforces the same rules for every
 * caller: these only decide what to draw.
 */

import { isProgramStaff, type ProgramRole } from "@/lib/workspace/types";

export type ErrorKind = "forced" | "unforced";

export interface PointErrorTag {
  pointId: string;
  kind: ErrorKind;
  /** Null once the person who set it has left. */
  taggedBy: string | null;
  taggedAt: string;
}

export const ERROR_KIND_WORD: Record<ErrorKind, string> = {
  forced: "Forced",
  unforced: "Unforced",
};

/**
 * A point that ended on an error, so one that can be tagged. A double fault
 * is not: nobody forced it. As the database reads it (`ilike '%Error%'`).
 */
export function isTaggableError(resultType: string | null | undefined) {
  return typeof resultType === "string" && /error/i.test(resultType);
}

/**
 * Advantage's own call on the point, or null where it has made none: a point
 * that is no error, and every error of a match whose errors were not judged
 * (`errorSplitJudged`), where "Unforced Error" only means "an error".
 */
export function advantageErrorKind(
  resultType: string | null | undefined,
  judged: boolean,
): ErrorKind | null {
  if (!judged || !isTaggableError(resultType)) return null;
  return /unforced/i.test(resultType!) ? "unforced" : "forced";
}

/**
 * Who may tag. A team match: its owner, coaches and staff, one tag for the
 * whole team; its players read it. A personal match: the person who made it.
 * Never on a read-only report (a share page, the sample).
 */
export function canTagErrors(input: {
  readOnly: boolean;
  /** The match belongs to a program (`matches.program_id`). */
  teamMatch: boolean;
  /** The viewer's role in that program, if any. */
  role: ProgramRole | null | undefined;
  /** The viewer made the match (`matches.created_by`). */
  isCreator: boolean;
}): boolean {
  if (input.readOnly) return false;
  if (input.teamMatch) {
    // `isProgramStaff` reads anything but "player" as staff, no role included.
    return input.role
      ? isProgramStaff({ kind: "team", role: input.role })
      : false;
  }
  return input.isCreator;
}

/** The kind the point reads as: the workspace's tag, else Advantage's call. */
export function shownErrorKind(
  tag: Pick<PointErrorTag, "kind"> | null | undefined,
  advantage: ErrorKind | null,
): ErrorKind | null {
  return tag?.kind ?? advantage;
}

/**
 * What choosing a kind in the menu stores: the kind, or null to remove the
 * tag when the choice is Advantage's own call (it needs no tag to say so).
 * `undefined`: nothing to do, the point already reads that way.
 */
export function tagForChoice(
  chosen: ErrorKind,
  tag: Pick<PointErrorTag, "kind"> | null | undefined,
  advantage: ErrorKind | null,
): ErrorKind | null | undefined {
  if (chosen === advantage) return tag ? null : undefined;
  return tag?.kind === chosen ? undefined : chosen;
}

/**
 * The row's second line for a tagged point: the kind and who changed it.
 * Null with no tag, where the row keeps its own line.
 */
export function errorTagLine(
  tag: Pick<PointErrorTag, "kind" | "taggedBy"> | null | undefined,
  names: ReadonlyMap<string, string | null>,
  viewerId: string | null,
): string | null {
  if (!tag) return null;
  const word = ERROR_KIND_WORD[tag.kind];
  if (tag.taggedBy && tag.taggedBy === viewerId) {
    return `${word} · changed by you`;
  }
  const name = tag.taggedBy ? names.get(tag.taggedBy) : null;
  return name ? `${word} · changed by ${name}` : `${word} · changed`;
}
