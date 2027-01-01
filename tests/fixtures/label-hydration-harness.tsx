import { type ComponentProps } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { LabelConsole } from "@/components/admin/labels/label-console";
import type { LabelMarks } from "@/lib/services/labels/marks";
import type { LabelSession } from "@/lib/services/labels/session";
import { labelSessionFixture, labelShot } from "./label-session";

/**
 * The console on a hard load: its HTML drawn as the server draws it, with
 * nothing in storage, then the browser's storage filled and React taking the
 * page over. `window.recoverable` is every error React recovered from while
 * hydrating (a mismatch is one: React #418), `window.calls` every write.
 *
 * The first point's first serve is a let and the serve after it was filed a
 * second serve, so the console's let fix is due on it (`letReplayPending`)
 * unless this browser already tried it: `?kept` stores that it did.
 */

declare global {
  interface Window {
    calls: unknown[][];
    recoverable: string[];
  }
}

window.calls = [];
window.recoverable = [];

type Props = ComponentProps<typeof LabelConsole>;

function session(): LabelSession {
  const base = labelSessionFixture();
  const [first, ...rest] = base.points;
  const server = first.server ?? "p1";
  const serve = (id: string, stroke: "first_serve" | "second_serve") =>
    labelShot(id, first.id, {
      hitter: server,
      stroke,
      result: stroke === "first_serve" ? "let" : "in",
      videoTime: stroke === "first_serve" ? 1 : 2,
    });
  const replay = serve("replay", "second_serve");
  return {
    ...base,
    points: [
      {
        ...first,
        checkedAt: null,
        shots: [
          serve("let", "first_serve"),
          { ...replay, seed: { ...replay, stroke: "second_serve" } } as never,
        ],
      },
      ...rest,
    ],
  };
}

const MARKS = {
  points: {},
  shots: {},
  suggestions: [],
  serveSides: {},
} as unknown as LabelMarks;

const ops = new Proxy(
  {},
  {
    get:
      (_, name) =>
      async (...args: unknown[]) => {
        window.calls.push([String(name), ...args]);
        return { ok: true };
      },
  },
) as Props["operations"];
const save =
  (name: string) =>
  async (...args: unknown[]) => {
    window.calls.push([name, ...args]);
    return { ok: true, status: "edited" };
  };

const page = (
  <LabelConsole
    session={session()}
    viewerKind="labeller"
    video={null}
    marks={MARKS}
    onSaveShot={save("shot") as Props["onSaveShot"]}
    onSaveShots={
      (async (writes: unknown[]) => {
        window.calls.push(["shots", writes]);
        return writes.map(() => ({ ok: true, status: "edited" }));
      }) as Props["onSaveShots"]
    }
    onSavePoint={save("point") as Props["onSavePoint"]}
    operations={ops}
    exit={{ href: "/label", label: "Back to my matches" }}
  />
);

const root = document.getElementById("root")!;
// The server's render: it has no storage.
window.localStorage.clear();
root.innerHTML = renderToString(page);
if (window.location.search === "?kept") {
  window.localStorage.setItem(
    `label-auto-fix:${session().id}:let-replay`,
    JSON.stringify(["replay"]),
  );
}
hydrateRoot(root, page, {
  onRecoverableError: (error) => {
    window.recoverable.push(String((error as Error)?.message ?? error));
  },
});
document.documentElement.dataset.hydrated = "true";
