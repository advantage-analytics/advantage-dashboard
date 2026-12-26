import { createRoot } from "react-dom/client";
import { LabelConsole } from "@/components/admin/labels/label-console";
import { labelSessionFixture } from "./label-session";

/**
 * The label console, its status writes held until the spec
 * settles them (`window.settleStatus`): a publish rebuilds the match, so the
 * wait is long enough to read. `?kind=practice` and `?as=admin` and
 * `?status=complete` pick the audience and the session.
 */

declare global {
  interface Window {
    settleStatus: (answer: unknown) => void;
  }
}

const query = new URLSearchParams(window.location.search);
const held = () =>
  new Promise<never>((resolve) => {
    window.settleStatus = resolve as (answer: unknown) => void;
  });
const operations = {
  submitSession: held,
  completeSession: held,
  reopenSession: held,
} as unknown as React.ComponentProps<typeof LabelConsole>["operations"];
const saved = async () => ({ ok: true, status: "edited" }) as const;

createRoot(document.getElementById("root")!).render(
  <LabelConsole
    session={{
      ...labelSessionFixture(),
      ...(query.get("kind") === "practice" ? { kind: "practice" } : {}),
      ...(query.get("status") === "complete" ? { status: "complete" } : {}),
    }}
    video={null}
    viewerKind={query.get("as") === "admin" ? "admin" : "labeller"}
    exit={{ href: "/admin/labels", label: "Back to Labels" }}
    links={[{ href: "/admin/matches/m1", label: "Player report" }]}
    onSaveShot={saved}
    onSavePoint={saved}
    operations={operations}
  />,
);
