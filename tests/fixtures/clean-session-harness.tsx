import { useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";

import { sourceKeysOf } from "@/components/dashboard/matches/match-detail/film/clean/clean-store";
import {
  useCleanSession,
  type CleanSession,
} from "@/components/dashboard/matches/match-detail/film/clean/use-clean-session";
import type { MatchPoint } from "@/lib/data/match-points-server";
import type { MatchScore } from "@/lib/services/labels/session";

/**
 * The real `useCleanSession`, for `clean-session-browser.spec.ts`. The match
 * as the page has it lives in localStorage, so a reload mounts it afresh and
 * the session picks its kept work up from IndexedDB. `__serve` is the page
 * reading the match again; `__saveStands` is the server's own check.
 */
export interface ServedMatch {
  points: MatchPoint[];
  ad: boolean;
  score: MatchScore | null;
}

let session: CleanSession;
let served = JSON.parse(localStorage.getItem("served")!) as ServedMatch;

function Room({ points, ad, score }: ServedMatch) {
  const now = useCleanSession(points, ad, "m1", undefined, false, score);
  useLayoutEffect(() => {
    session = now;
  });
  return <p>{now.unsaved ? "unsaved" : "nothing to save"}</p>;
}

const root = createRoot(document.getElementById("root")!);
const draw = () => flushSync(() => root.render(<Room {...served} />));
draw();

Object.assign(window, {
  __serve: (next: ServedMatch) => {
    localStorage.setItem("served", JSON.stringify(next));
    served = next;
    draw();
  },
  __check: (id: string) => flushSync(() => session.setChecked(id, true)),
  __undo: () => flushSync(() => session.undo()),
  __servers: () => session.rows.map((p) => p.server),
  __saveStands: () =>
    session.beganFrom.exact === sourceKeysOf(served.points, served.ad).exact,
});
