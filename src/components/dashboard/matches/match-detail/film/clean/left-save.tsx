"use client";

import { startTransition, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";

/**
 * A check's last save, still going after its page was left. Coming straight
 * back would otherwise start from the match and the browser's copy as they
 * were before it, and read that save as somebody else's change. In a file of
 * its own: every viewer's film tab asks, and only a checker's has the rest.
 */
const going = new Map<string, Promise<unknown>>();

/** A connection that hangs does not keep the video away for longer. */
const LONGEST_MS = 10_000;

export function saveAfterLeaving(matchId: string, save: Promise<unknown>) {
  const done = Promise.race([
    save.catch(() => null),
    new Promise((settle) => window.setTimeout(settle, LONGEST_MS)),
  ]).finally(() => {
    if (going.get(matchId) === done) going.delete(matchId);
  });
  going.set(matchId, done);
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
    void Promise.resolve(going.get(matchId)).then(() => {
      if (gone) return;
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
