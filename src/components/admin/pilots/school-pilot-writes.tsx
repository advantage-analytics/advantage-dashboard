"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  SchoolPilotDialog,
  type EditablePilot,
  type PilotSchoolOption,
  type SchoolPilotValues,
} from "@/components/admin/pilots/school-pilot-dialog";
import { useProgramSearch } from "@/components/dashboard/schedule/static/use-program-search";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SCHOOL_PILOT_HOURS_FROM } from "@/lib/data/school-pilots-view";
import { squadLabel, toSquad } from "@/lib/data/squad";
import {
  adminEndPilot,
  adminSaveSchoolPilot,
  type AdminTeamOutcome,
} from "@/lib/services/programs/admin-team-actions";
import { actionRejected } from "@/lib/ui/action-rejected";

/**
 * A school pilot's three writes, for Admin › Pilots › Schools and a team's own
 * admin page alike. Each is mounted only while open, keeps a refusal in its
 * dialog, and refreshes the page behind it before closing.
 */

export function useWrite(onClose: () => void) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);
  const run = (write: () => Promise<AdminTeamOutcome>) => {
    if (pending) return;
    setProblem(null);
    start(async () => {
      const result = await write().catch(actionRejected);
      if (!result.ok) {
        setProblem(result.error);
        return;
      }
      router.refresh();
      onClose();
    });
  };
  const clearProblem = () => setProblem(null);
  return { pending, problem, run, clearProblem };
}

export function EditSchoolPilot({
  row,
  today,
  onClose,
}: {
  row: EditablePilot;
  today: string;
  onClose: () => void;
}) {
  const { pending, problem, run } = useWrite(onClose);
  return (
    <SchoolPilotDialog
      row={row}
      today={today}
      pending={pending}
      problem={problem}
      onSave={(values) =>
        run(() => adminSaveSchoolPilot({ ...values, start: false }))
      }
      onClose={onClose}
    />
  );
}

export function StartSchoolPilot({
  school,
  onPilot = [],
  today,
  onClose,
}: {
  /** The team, when started from its own page; otherwise it is searched for. */
  school?: PilotSchoolOption;
  /** Teams whose pilot is running, which cannot be started again. */
  onPilot?: readonly string[];
  today: string;
  onClose: () => void;
}) {
  const { pending, problem, run } = useWrite(onClose);
  const [query, setQuery] = useState("");
  const found = useProgramSearch(query);
  return (
    <SchoolPilotDialog
      fixedSchool={school}
      schools={found.flatMap(({ id, schoolName, team }) =>
        id
          ? {
              programId: id,
              schoolName,
              squad: squadLabel(toSquad(team)) ?? "",
              onPilot: onPilot.includes(id),
            }
          : [],
      )}
      onSearch={setQuery}
      today={today}
      pending={pending}
      problem={problem}
      onSave={(values: SchoolPilotValues) =>
        run(() => adminSaveSchoolPilot({ ...values, start: true }))
      }
      onClose={onClose}
    />
  );
}

/** What ending a pilot does, which depends on whether plans have begun. */
function endPilotDescription(today: string): string {
  return today >= SCHOOL_PILOT_HOURS_FROM
    ? "New uploads stop now. Everything already sent stays."
    : "Their hours stop on January 1. Everything already sent stays.";
}

export function EndSchoolPilot({
  programId,
  schoolName,
  today,
  onClose,
}: {
  programId: string;
  schoolName: string;
  today: string;
  onClose: () => void;
}) {
  const { pending, problem, run } = useWrite(onClose);
  return (
    <ConfirmDialog
      open
      onOpenChange={(next) => {
        if (!next && !pending) onClose();
      }}
      tone="danger"
      title={`End ${schoolName}'s pilot?`}
      description={endPilotDescription(today)}
      confirmLabel="End pilot"
      pendingLabel="Ending…"
      pending={pending}
      error={problem}
      onConfirm={() => run(() => adminEndPilot(programId))}
    />
  );
}
