import { createRoot } from "react-dom/client";

import { CleanBar } from "@/components/dashboard/matches/match-detail/film/clean/clean-bar";

/**
 * The room's bar just after a save, at the watching list's width.
 * `?state=checked` is a match all checked, watched again, on an open point;
 * `?state=checked-none` the same with no point open; `?state=new` one nobody
 * has checked, and `?state=some` one part checked on an earlier visit.
 * `?fixes=6` is how many points the check just ended changed, and
 * `?status=saved` (or any other kind) is the bar while checking, with
 * `&left=0` once nothing is left. `?width=` is the list's.
 */
const query = new URLSearchParams(location.search);
const state = query.get("state");
const kind = query.get("status");
const left = Number(query.get("left") ?? 2);
const none = state?.startsWith("checked") || left === 0;
const noop = () => {};

createRoot(document.getElementById("root")!).render(
  <div style={{ width: Number(query.get("width") ?? 320), background: "#111" }}>
    <CleanBar
      words={none ? null : "2 to check"}
      left={none ? 0 : 2}
      started={state !== "new"}
      pointOpen={state !== "checked-none"}
      cleaning={kind !== null}
      status={
        kind === "held" || kind === "refused"
          ? {
              kind: "held",
              error:
                "The point at 30\u201315 in Set 1, Game 5 isn't saved. Choose how it ended.",
              pointId: "p1",
            }
          : { kind: (kind ?? "none") as "none" }
      }
      fixes={Number(query.get("fixes") ?? 0)}
      verified={false}
      saved={!state && !kind}
      onNext={noop}
      onStart={() => {
        document.body.dataset.started = "yes";
      }}
      onDone={noop}
      onUndo={() => {
        document.body.dataset.undone = "yes";
      }}
    />
  </div>,
);
