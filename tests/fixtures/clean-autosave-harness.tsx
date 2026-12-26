import { useCallback, useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";

import type {
  SaveCleanMatchInput,
  SaveCleanMatchResult,
} from "@/app/dashboard/matches/(detail)/[matchId]/clean-save-actions";
import { CleanBar } from "@/components/dashboard/matches/match-detail/film/clean/clean-bar";
import { sourceKeysOf } from "@/components/dashboard/matches/match-detail/film/clean/clean-store";
import {
  useCleanAutosave,
  type SaveStatus,
} from "@/components/dashboard/matches/match-detail/film/clean/use-clean-autosave";
import {
  useCleanSession,
  type CleanSession,
} from "@/components/dashboard/matches/match-detail/film/clean/use-clean-session";
import type { MatchPoint } from "@/lib/data/match-points-server";

/**
 * Check match's saving, for `clean-autosave.spec.ts`: the real session, timer
 * and bar over a stand-in for the server that keeps the match in
 * localStorage, refuses a save made from anything but what it holds, and can
 * be told to fail. `__sent` is every save it was asked for.
 */
interface Served {
  points: MatchPoint[];
}
type Mode = "ok" | "down" | "lost" | "hold";

const stored = () => JSON.parse(localStorage.getItem("served")!) as Served;
let session: CleanSession;
let status: SaveStatus;
let mode: Mode = "ok";
const sent: SaveCleanMatchInput[] = [];
let ended: unknown = null;
let leaveCheck: () => Promise<unknown> = async () => null;

async function save(input: SaveCleanMatchInput): Promise<SaveCleanMatchResult> {
  sent.push(input);
  const ticked = new Set(
    session.rows.filter((row) => row.checkedAt).map((row) => row.id),
  );
  // The check itself is stored too (`self_cleaned`), as the server does.
  const made = session.points.map((point) => ({
    ...point,
    cleaned: ticked.has(point.id),
  }));
  await new Promise((done) => setTimeout(done, 50));
  if (mode === "down") throw new Error("down");
  const now = stored().points;
  const landed =
    input.going?.unanswered !== undefined &&
    localStorage.getItem("wrote") === JSON.stringify(input.going.unanswered);
  if (input.sourceKey !== sourceKeysOf(now, false).exact && !landed) {
    return { ok: false, error: "moved", code: "changed" };
  }
  localStorage.setItem("wrote", JSON.stringify(input.rows));
  localStorage.setItem("served", JSON.stringify({ points: made }));
  if (mode === "lost") throw new Error("no answer");
  return {
    ok: true,
    changed: 1,
    statsRebuilt: true,
    next: {
      sourceIds: made.map((p) => p.id),
      keys: sourceKeysOf(made, false),
      opened: input.going?.opened ?? `backup-${sent.length}`,
      held:
        mode === "hold"
          ? [{ pointId: "p2", error: "Point p2 isn't saved." }]
          : [],
    },
  };
}

function Room() {
  const [served, setServed] = useState(stored);
  const [cleaning, setCleaning] = useState(true);
  const refresh = useCallback(() => setServed(stored()), []);
  const now = useCleanSession(served.points, false, "m-auto");
  const left = now.total - now.checked;
  const auto = useCleanAutosave({
    clean: now,
    matchId: "m-auto",
    save,
    cleaning,
    left,
    onAway: refresh,
  });
  useLayoutEffect(() => {
    session = now;
    status = auto.status;
    leaveCheck = async () => {
      const result = await auto.leave();
      if (!result.stay) setCleaning(false);
      return result;
    };
  });
  return (
    <div style={{ width: 420, background: "#111" }}>
      <CleanBar
        words={left === 0 ? null : `${left} to check`}
        left={left}
        started
        pointOpen
        cleaning={cleaning}
        verified={false}
        status={auto.status}
        onGoTo={(id) => {
          document.body.dataset.went = id;
        }}
        onNext={() => {}}
        onStart={() => setCleaning(true)}
        onDone={() => {
          void leaveCheck().then((result) => {
            ended = result;
          });
        }}
      />
    </div>
  );
}

const root = createRoot(document.getElementById("root")!);
root.render(<Room />);

Object.assign(window, {
  __check: (id: string) => flushSync(() => session.setChecked(id, true)),
  __undo: () => flushSync(() => session.undo()),
  __mode: (next: Mode) => {
    mode = next;
  },
  __sent: () => sent,
  __state: () => ({
    status,
    checked: session.checked,
    canUndo: session.canUndo,
    unsaved: session.unsaved,
    opened: session.opened,
    ended,
  }),
  __elsewhere: () => {
    const { points } = stored();
    points[0] = { ...points[0], resultType: "Winner" };
    localStorage.setItem("served", JSON.stringify({ points }));
  },
  __unmount: () => root.unmount(),
});
