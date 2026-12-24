import { createRoot } from "react-dom/client";

import { CleanBar } from "@/components/dashboard/matches/match-detail/film/clean/clean-bar";

/**
 * The room's bar just after a save, at the watching list's width.
 * `?state=checked` is a match all checked, watched again, on an open point;
 * `?state=checked-none` the same with no point open.
 */
const state = new URLSearchParams(location.search).get("state");
const noop = () => {};

createRoot(document.getElementById("root")!).render(
  <div style={{ width: 320, background: "#111" }}>
    <CleanBar
      words={state ? null : "2 points to check"}
      pointOpen={state !== "checked-none"}
      cleaning={false}
      verified={false}
      saved={!state}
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
