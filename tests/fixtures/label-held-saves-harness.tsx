import { type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { LabelSessionConsole } from "@/components/admin/labels/label-session-console";
import type { HeldWrite } from "@/lib/services/labels/held-writes";
import { labelSessionFixture } from "./label-session";

/**
 * The session console with its saves held (use-held-saves.ts), on the made-up
 * match. `window.calls` is every request the page would have made, in order;
 * `window.offline` makes the held save fail as a dropped connection does.
 */

declare global {
  interface Window {
    calls: unknown[][];
    offline: boolean;
  }
}

window.calls = [];
window.offline = false;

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
      : edited;

const session = labelSessionFixture();
const shot = session.points[0].shots.find((s) => s.status !== "deleted")!;

createRoot(document.getElementById("root")!).render(
  <LabelSessionConsole
    session={session}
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
    saveHeld={async (writes) => {
      if (window.offline) throw new Error("offline");
      window.calls.push(["held", writes]);
      return writes.map(answerFor);
    }}
    operations={
      {
        setChecked: call("setChecked", { ok: true, checkedAt: null }),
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
