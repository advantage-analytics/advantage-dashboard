import { createRoot } from "react-dom/client";

import { CleanBar } from "@/components/dashboard/matches/match-detail/film/clean/clean-bar";

/** The room's bar just after a save, at the watching list's width. */
const noop = () => {};

createRoot(document.getElementById("root")!).render(
  <div style={{ width: 320, background: "#111" }}>
    <CleanBar
      words="2 points to check"
      cleaning={false}
      verified={false}
      saved
      onNext={noop}
      onStart={noop}
      onDone={noop}
      onUndo={() => {
        document.body.dataset.undone = "yes";
      }}
    />
  </div>,
);
