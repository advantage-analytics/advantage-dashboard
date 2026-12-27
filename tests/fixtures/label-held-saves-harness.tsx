import { type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { LabelSessionConsole } from "@/components/admin/labels/label-session-console";
import { HELD_OPERATIONS } from "@/lib/services/labels/held-operations";
import type { HeldWrite } from "@/lib/services/labels/held-writes";
import { labelSessionFixture } from "./label-session";

/**
 * The session console with its saves held (use-held-saves.ts), on the made-up
 * match. `window.calls` is every request the page would have made, in order;
 * `window.offline` makes the held save fail as a dropped connection does, and
 * `window.refuses` has the server refuse it and answer every row as stored.
 */

declare global {
  interface Window {
    calls: unknown[][];
    offline: boolean;
    refuses: boolean;
    /** It refuses, and has no rows to give: the session is someone else's. */
    takenAway: boolean;
    /** A refresh answers with the match as it is stored. */
    rereads?: boolean;
  }
}

window.calls = [];
window.offline = false;
window.refuses = false;
window.takenAway = false;

type Props = ComponentProps<typeof LabelSessionConsole>;
const call =
  <Answer,>(name: string, answer: Answer) =>
  async (...args: unknown[]) => {
    window.calls.push([name, ...args]);
    return answer;
  };
const edited = { ok: true, status: "edited" } as const;
const answerFor = (write: HeldWrite) =>
  write.kind === "shots"
    ? write.writes.map(() => edited)
    : write.kind === "checked"
      ? { ok: true, checkedAt: write.value ? "2026-12-26T00:00:00Z" : null }
      : write.kind === "op"
        ? ({ ok: true } as const)
        : edited;

const session = labelSessionFixture();
const shot = session.points[0].shots.find((s) => s.status !== "deleted")!;

/** `router.refresh()` reads the match again when `window.rereads` is set. */
const root = createRoot(document.getElementById("root")!);
window.addEventListener("harness-refresh", () => {
  if (window.rereads) draw(labelSessionFixture());
});

const draw = (read: typeof session) =>
  root.render(
    <LabelSessionConsole
      session={read}
      video={null}
      viewerKind="admin"
      initialExpandedPointId={session.points[0].id}
      initialSelectedShotId={shot.id}
      readPlayersSwitched={async () => null}
      onSaveShot={call("shot", edited) as Props["onSaveShot"]}
      onSaveShots={
        (async (writes: unknown[]) => {
          window.calls.push(["shots", writes]);
          return writes.map(() => edited);
        }) as Props["onSaveShots"]
      }
      onSavePoint={call("point", edited) as Props["onSavePoint"]}
      saveHeld={
        (async (writes: HeldWrite[]) => {
          if (window.offline) throw new Error("offline");
          window.calls.push(["held", writes]);
          if (window.takenAway) {
            return {
              answers: writes.map(() => ({ error: "That was refused." })),
            };
          }
          if (window.refuses) {
            return {
              answers: writes.map(() => ({ error: "That was refused." })),
              points: labelSessionFixture().points,
            };
          }
          return { answers: writes.map(answerFor), changed: [] };
        }) as Props["saveHeld"]
      }
      operations={
        {
          // Every row operation, so one that went by itself would be seen.
          ...Object.fromEntries(
            HELD_OPERATIONS.map((name) => [name, call(name, { ok: true })]),
          ),
          setChecked: call("setChecked", { ok: true, checkedAt: null }),
          completeSession: call("completeSession", {
            ok: true,
            status: "complete",
          }),
          undo: call("undo", {
            ok: true,
            undone: null,
            changed: [],
            removedPointIds: [],
            remaining: 0,
            redoable: 0,
          }),
          redo: call("redo", {
            ok: true,
            redone: null,
            changed: [],
            removedPointIds: [],
            remaining: 0,
          }),
        } as unknown as Props["operations"]
      }
    />,
  );
document.documentElement.dataset.hydrated = "true";

draw(session);
