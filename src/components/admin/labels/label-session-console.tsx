"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { useRouter } from "next/navigation";
import { LabelConsole } from "@/components/admin/labels/label-console";
import { LabelDetailsDialog } from "@/components/admin/labels/label-details-dialog";
import type { MatchDetailsOperations } from "@/components/label/match-details";
import { fetchLabelMatch } from "@/components/label/match-reads";
import type { LabelSession } from "@/lib/services/labels/session";

const readAsAdmin = fetchLabelMatch("admin");

/**
 * How long an answer about the players' order is trusted. The heartbeat
 * brings one a minute while the console is worked, so a press after longer
 * than this is someone coming back to a console that sat on screen.
 */
const TRUST_MS = 75_000;

/**
 * The console as a page mounts it, remounted whenever the match's players are
 * switched: it holds its own copy of the rows, and the switch rewrites every
 * one of them on the server.
 *
 * A console open in another tab, or on someone else's screen, is asked too: it
 * still draws the players the old way round, and a save from it would put one
 * row back. It checks when it is looked at again, and while it is being worked
 * the once-a-minute heartbeat's answer says which way round they are now
 * (console-beat-session.ts), so no request is made only to ask. A console that
 * sat on screen untouched has no heartbeat, so the first key or pointer press
 * after `TRUST_MS` without an answer asks before the edit it starts can land
 * the old way round. It reads the page afresh once they differ.
 *
 * With `details`, an admin's ⋯ opens the match's details over the console. A
 * change there reads the page again, and one to what the console keeps its own
 * copy of (the scoring, the start, the end) mounts it afresh on the answer.
 */
export function LabelSessionConsole({
  readPlayersSwitched,
  details,
  ...props
}: Omit<ComponentProps<typeof LabelConsole>, "onShowDetails"> & {
  details?: MatchDetailsOperations;
  readPlayersSwitched: (sessionId: string) => Promise<boolean | null>;
}) {
  const router = useRouter();
  const sessionId = props.session.id;
  const known = props.session.playersSwitched;
  const switched = known === true;

  const open = props.session.status === "labelling";
  /** When the players' order was last answered, by a check or a heartbeat. */
  const answeredAt = useRef(0);
  useEffect(() => {
    if (!open || known === undefined) return;
    let stopped = false;
    answeredAt.current = Date.now();
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      answeredAt.current = Date.now();
      const now = await readPlayersSwitched(sessionId).catch(() => null);
      if (!stopped && now !== null && now !== known) router.refresh();
    };
    const onVisible = () => void check();
    const onInput = () => {
      if (Date.now() - answeredAt.current > TRUST_MS) void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    document.addEventListener("keydown", onInput, true);
    document.addEventListener("pointerdown", onInput, true);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisible);
      document.removeEventListener("keydown", onInput, true);
      document.removeEventListener("pointerdown", onInput, true);
    };
  }, [known, open, readPlayersSwitched, router, sessionId]);

  const beat = props.operations?.recordWorkBeat;
  const operations = useMemo(() => {
    if (!props.operations || !beat || !open || known === undefined) {
      return props.operations;
    }
    return {
      ...props.operations,
      recordWorkBeat: async (...args: Parameters<typeof beat>) => {
        const answer = await beat(...args);
        const now = answer.playersSwitched;
        if (typeof now === "boolean") answeredAt.current = Date.now();
        if (typeof now === "boolean" && now !== known) router.refresh();
        return answer;
      },
    };
  }, [props.operations, beat, open, known, router]);

  const [detailsOpen, setDetailsOpen] = useState(false);
  // Set once such a change is saved, then the session on screen at the time:
  // the next one read takes its place, in a console mounted on it.
  const [stale, setStale] = useState<LabelSession | "saved" | null>(null);
  const [mounts, setMounts] = useState(0);
  if (stale === "saved") {
    setStale(props.session);
  } else if (stale !== null && props.session !== stale) {
    setStale(null);
    setMounts(mounts + 1);
  }

  return (
    <>
      <LabelConsole
        key={`${switched ? "switched" : "as-uploaded"}-${mounts}`}
        {...props}
        operations={operations}
        {...(details ? { onShowDetails: () => setDetailsOpen(true) } : {})}
      />
      {detailsOpen && details ? (
        <LabelDetailsDialog
          sessionId={sessionId}
          name={`${props.session.player1Name} vs ${props.session.player2Name}`}
          read={readAsAdmin}
          operations={{
            ...details,
            saveFields: async (...args) => {
              const result = await details.saveFields(...args);
              if (!("error" in result)) setStale("saved");
              return result;
            },
          }}
          onSaved={() => router.refresh()}
          onClose={() => setDetailsOpen(false)}
        />
      ) : null}
    </>
  );
}
