import { useState, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { labelMatch } from "@/app/design/labels/fixture";
import { LabelSessionConsole } from "@/components/admin/labels/label-session-console";
import { labelSessionFixture } from "./label-session";

/**
 * An admin's session page: the console with the match's details behind its ⋯,
 * on the made-up match. `window.serverRead(patch)` is the page read again;
 * `?labeller` leaves the details out, as a labeller's page does.
 */

declare global {
  interface Window {
    serverRead: (patch?: object) => void;
    saved: unknown[][];
  }
}

window.saved = [];
window.fetch = async () =>
  new Response(
    JSON.stringify({ ok: true, match: labelMatch({ sessionId: "s1" }) }),
  );

type Props = ComponentProps<typeof LabelSessionConsole>;
const save =
  (name: string) =>
  async (...args: unknown[]) => {
    window.saved.push([name, ...args]);
    return { ok: true };
  };
const details = {
  saveFields: save("saveFields"),
  saveEdits: save("saveEdits"),
  saveMatch: save("saveMatch"),
  switchPlayers: save("switchPlayers"),
} as Props["details"];
const wrote = async () => ({ ok: true, status: "edited" }) as const;

function Page() {
  const [session, setSession] = useState(labelSessionFixture);
  window.serverRead = (patch) => setSession((now) => ({ ...now, ...patch }));
  return (
    <LabelSessionConsole
      session={session}
      video={null}
      viewerKind="admin"
      readPlayersSwitched={async () => null}
      onSaveShot={wrote}
      onSavePoint={wrote}
      operations={{} as Props["operations"]}
      {...(window.location.search.includes("labeller") ? {} : { details })}
    />
  );
}

createRoot(document.getElementById("root")!).render(<Page />);
document.documentElement.dataset.hydrated = "true";
