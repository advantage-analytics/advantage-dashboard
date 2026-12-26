"use client";

import { startTransition, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";

/**
 * The last save of a check whose page was left, going or done. The page can
 * come back as it was before the check's saves (straight back, or the
 * browser's Back), and would read them as somebody else's change. So this
 * stays until the match has been read again.
 */
const going = new Map<string, Promise<unknown>>();

/** A connection that hangs does not keep the video away for longer. */
const LONGEST_MS = 10_000;

export function saveAfterLeaving(matchId: string, save: Promise<unknown>) {
  const done = Promise.race([
    save.catch(() => null),
    new Promise((settle) => window.setTimeout(settle, LONGEST_MS)),
  ]);
  going.set(matchId, done);
  return done;
}

/** `children`, once that save is in and the page has read the match again. */
export function AfterLeftSave({
  matchId,
  pending,
  children,
}: {
  matchId: string;
  pending: ReactNode;
  children: ReactNode;
}) {
  const router = useRouter();
  const [waiting, setWaiting] = useState(() => going.has(matchId));
  useEffect(() => {
    if (!waiting) return;
    let gone = false;
    const save = going.get(matchId);
    void Promise.resolve(save).then(() => {
      if (gone) return;
      if (going.get(matchId) === save) going.delete(matchId);
      // Together: the room opens on the points the refresh brings.
      startTransition(() => {
        router.refresh();
        setWaiting(false);
      });
    });
    return () => {
      gone = true;
    };
  }, [waiting, matchId, router]);
  return waiting ? pending : children;
}
