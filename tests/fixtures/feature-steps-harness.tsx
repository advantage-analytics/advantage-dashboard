import { useState } from "react";
import { createRoot } from "react-dom/client";

import { FeatureSteps } from "@/components/dashboard/onboarding/feature-steps";
import type { FeatureStep } from "@/lib/onboarding/whats-new";

/** Three steps: one that has to be reached, one that never comes, one there. */
const STEPS: FeatureStep[] = [
  {
    targets: ["#hidden-target", "#first"],
    reach: "#way",
    title: "First",
    body: "One",
    side: "right",
  },
  { targets: ["#never"], title: "Second", body: "Two", side: "right" },
  { targets: ["#third"], title: "Third", body: "Three", side: "right" },
];

function Harness() {
  const [there, setThere] = useState(false);
  const [presses, setPresses] = useState(0);
  const [ended, setEnded] = useState(0);
  const [menu, setMenu] = useState(false);
  return (
    <div style={{ padding: 40, display: "grid", gap: 24, width: 160 }}>
      <button
        id="way"
        onClick={() => {
          setPresses((n) => n + 1);
          // The first press is lost, as on a page still loading.
          if (presses > 0) setThere(true);
        }}
      >
        Way {presses}
      </button>
      <div id="hidden-target" style={{ display: "none" }} />
      {there && <div id="first">First target</div>}
      <div id="third">Third target</div>
      <button
        id="menu-button"
        onClick={() => {
          setEnded((n) => n + 1);
          setMenu(true);
        }}
      >
        Open menu
      </button>
      {menu && (
        <div role="menu" tabIndex={-1} ref={(el) => el?.focus()}>
          Menu
        </div>
      )}
      <output id="ended">{ended}</output>
      {ended === 0 && (
        <FeatureSteps steps={STEPS} onEnd={() => setEnded((n) => n + 1)} />
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Harness />);
