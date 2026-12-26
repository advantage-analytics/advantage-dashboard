import "./upload-journey-env";

import { createRoot } from "react-dom/client";

import { WizardReproductionHarness } from "@/app/wizard-reproduction/wizard-reproduction-harness";

/**
 * The real upload wizard (`UploadMatchFlow`) inside the providers the
 * dashboard layout gives it, for a signed-in player in a personal workspace.
 * It is the same mount `/wizard-reproduction` serves from a dev server, here
 * in a bundle so it runs in CI with no server and no keys.
 */
createRoot(document.getElementById("root")!).render(
  <WizardReproductionHarness mode="new" />,
);

document.documentElement.dataset.hydrated = "true";
