import {
  draftScoutingSubject,
  linkScoutingSubject,
  type SeedSubject,
} from "@/components/dashboard/matches/new-match-wizard/subject-eligibility";
import type { Workspace } from "@/lib/workspace/types";
import { getRosterPlayerOptions } from "@/lib/data/roster-server";
import {
  resolveRosterSubject,
  type RosterSubjectInput,
} from "@/lib/wizard/roster-subject";

/**
 * Who the For field opens on — a `?player=` link, a resumed draft's saved
 * player, or an older draft's saved name — or null when nobody on the active
 * program's roster is named, and the picker asks. The ranking is
 * `resolveRosterSubject()`.
 *
 * Every input is untrusted (a URL, or a payload the viewer wrote), so this is
 * a lookup and not a translation: `program_roster_full` returns nothing to a
 * non-member, which makes another program's id resolve to null rather than to
 * a stranger. Players only: `rosterPlayerOptions` drops staff seats, and the
 * For field must offer nobody its own picker would not.
 *
 * Skips the roster read entirely when there is nothing to look up.
 *
 * A draft saved as SCOUTING resumes as scouting, when `workspace` is passed
 * and its viewer may still scout there (`draftScoutingSubject()`: owner,
 * coach or staff of a team). It names nobody, so no roster is read for it —
 * unless a `?player=` link is also present, which is the newer choice and
 * outranks a draft's answer here exactly as it outranks a saved player: the
 * link is looked up first, and only its miss falls back to scouting.
 *
 * A `?subject=scouting` LINK (`input.linkSubject`) seeds scouting the same way,
 * for the same viewers (`linkScoutingSubject()`), and is the weakest answer
 * here. A `?player=` link that names someone on the roster outranks it — a
 * named player is the more specific choice, and the one that binds an id.
 * A resumed draft switches it off altogether: the draft's answers were given
 * for its own subject, and opening them under Scouting would put one of our
 * players' name, style and scheduled line into a scouting match's seat one.
 * Anything else in the parameter is ignored.
 */
export async function rosterSubjectFor(
  programId: string,
  input: RosterSubjectInput,
  workspace?: Pick<Workspace, "kind" | "role">,
): Promise<SeedSubject | null> {
  const { linkPlayerId, draft, linkSubject } = input;
  const linked =
    workspace && !draft ? linkScoutingSubject(linkSubject, workspace) : null;
  if (!linkPlayerId && !draft) return linked;
  const scouting = workspace ? draftScoutingSubject(draft, workspace) : null;
  if (scouting && !linkPlayerId) return scouting;
  return (
    resolveRosterSubject(await getRosterPlayerOptions(programId), input) ??
    scouting ??
    linked
  );
}
