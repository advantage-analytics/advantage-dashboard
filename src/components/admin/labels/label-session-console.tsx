"use client";

import { useEffect, useMemo, useState, type ComponentProps } from "react";
import { useRouter } from "next/navigation";
import { LabelConsole } from "@/components/admin/labels/label-console";

/**
 * The console as a page mounts it, remounted whenever the match's players are
 * switched: it holds its own copy of the rows, and the switch rewrites every
 * one of them on the server. It comes back on the overview, which is where the
 * switch was pressed, rather than where the page first opened.
 *
 * A console open in another tab, or on someone else's screen, is asked too: it
 * still draws the players the old way round, and a save from it would put one
 * row back. It checks when it is looked at again, and while it is being worked
 * the once-a-minute heartbeat's answer says which way round they are now
 * (console-beat-session.ts), so no request is made only to ask. It reads the
 * page afresh once they differ.
 */
export function LabelSessionConsole({
  readPlayersSwitched,
  ...props
}: ComponentProps<typeof LabelConsole> & {
  readPlayersSwitched: (sessionId: string) => Promise<boolean | null>;
}) {
  const router = useRouter();
  const sessionId = props.session.id;
  const known = props.session.playersSwitched;
  const switched = known === true;
  const [seen, setSeen] = useState({ switched, moved: false });
  if (seen.switched !== switched) setSeen({ switched, moved: true });

  const open = props.session.status === "labelling";
  useEffect(() => {
    if (!open || known === undefined) return;
    let stopped = false;
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      const now = await readPlayersSwitched(sessionId).catch(() => null);
      if (!stopped && now !== null && now !== known) router.refresh();
    };
    const onVisible = () => void check();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVisible);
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
        if (typeof now === "boolean" && now !== known) router.refresh();
        return answer;
      },
    };
  }, [props.operations, beat, open, known, router]);

  return (
    <LabelConsole
      key={switched ? "switched" : "as-uploaded"}
      {...props}
      operations={operations}
      initialLayoutMode={seen.moved ? "overview" : props.initialLayoutMode}
    />
  );
}
