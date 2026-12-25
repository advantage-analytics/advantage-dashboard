import React from "react";
import { createRoot } from "react-dom/client";
import { useAutoAdvance } from "@/components/dashboard/matches/new-match-wizard/useAutoAdvance";

/**
 * The real `useAutoAdvance` under real React and real timers, over a stand-in
 * for the wizard's state. `window.setWizard` changes it from the spec.
 */
type Patch = Record<string, unknown>;

const READY = {
  step: "file",
  isProcessingProvider: true,
  isProbing: false,
  uploadedFile: { name: "match.mp4" },
  videoPick: 1,
  videoProbe: { durationSeconds: 5400 },
  videoWarnings: [],
  videoNotices: [],
  plansActive: false,
  quotaPlanId: "free",
  quotaPastDue: false,
  remainingQuotaSeconds: 36_000,
  quotaFreeMatchSeconds: 0,
  eligibility: { ok: true },
};

function App() {
  const [state, setState] = React.useState<Patch>({ ...READY, videoPick: 0 });
  Object.assign(window, {
    setWizard: (patch: Patch) => setState((s) => ({ ...s, ...patch })),
    pick: (patch: Patch = {}) =>
      setState((s) => ({
        ...READY,
        videoPick: (s.videoPick as number) + 1,
        ...patch,
      })),
  });
  const wizard = {
    ...state,
    handleFileContinue: () => setState((s) => ({ ...s, step: "trim" })),
  };
  useAutoAdvance(wizard as never, {
    continueDisabled: false,
    rosterLoading: false,
  });
  return (
    <>
      <h1 tabIndex={-1} data-wizard-title="">
        {String(state.step)}
      </h1>
      <button>Replace</button>
      {state.dialog ? <div role="dialog" data-state="open" /> : null}
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
