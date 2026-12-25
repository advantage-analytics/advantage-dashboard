import Link from "next/link";
import type { AssignedLabelSession } from "@/lib/data/label-assignments-server";
import { shortDate } from "@/lib/data/match-utils";
import { advButton } from "@/lib/ui/adv-button";
import { controlName } from "@/lib/ui/control-name";
import { cn } from "@/lib/utils";

/**
 * The sessions the board does not carry, listed under it on `/label`:
 * practice sets, and any match assigned outside the queue. One row each: what
 * it is, how far it has got, and the way in. A row never names the match's
 * players, program or id, which the row type does not even carry.
 *
 * No hooks, so it renders on the server and in the offline spec alike.
 */

/** "Practice set", or "Assigned Nov 2" for a match outside the queue. */
function rowName(session: AssignedLabelSession): string {
  // A practice copy says only that: no set number, nothing about the match.
  if (session.practice) return "Practice set";
  return session.assignedAt
    ? `Assigned ${shortDate(session.assignedAt)}`
    : "Assigned";
}

/** Opened in the console at least once, or already worked on. */
const isStarted = (session: AssignedLabelSession) =>
  session.checked > 0 || session.openCounts !== null;

function rowState(session: AssignedLabelSession): string {
  if (session.status === "submitted") return "Handed in";
  if (!isStarted(session)) return "Not started";
  return `${session.checked} of ${session.total} points checked`;
}

export function AssignedSessionsList({
  sessions,
}: {
  sessions: readonly AssignedLabelSession[];
}) {
  if (sessions.length === 0) return null;
  return (
    <div className="rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] px-6 shadow-[var(--shadow-card)]">
      {sessions.map((session) => {
        const name = rowName(session);
        const state = rowState(session);
        const action =
          session.status === "submitted"
            ? "View"
            : isStarted(session)
              ? "Continue"
              : "Start";
        return (
          <div
            key={session.id}
            data-label-session={session.id}
            data-label-status={session.status}
            className="flex h-[56px] items-center gap-4 border-b border-[var(--border-hairline)] text-[13px] last:border-b-0"
          >
            <span className="w-[180px] shrink-0 truncate text-[var(--ink-900)] tabular-nums">
              {name}
            </span>
            <span className="min-w-0 flex-1 truncate text-[var(--ink-600)] tabular-nums">
              {state}
            </span>
            <Link
              href={`/label/${session.id}`}
              aria-label={`${action}, ${name}, ${state}`}
              {...controlName("label_assigned_row")}
              className={cn(advButton("outline", "sm"), "shrink-0")}
            >
              {action}
            </Link>
          </div>
        );
      })}
    </div>
  );
}
