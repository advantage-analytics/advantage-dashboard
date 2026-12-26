import { createRoot } from "react-dom/client";

import { OnboardingFlow } from "@/app/onboarding/onboarding-flow";

/**
 * The real `OnboardingFlow`, mounted the way `/onboarding` mounts it for a
 * new account with no invitation waiting. Its three server actions are
 * `onboarding-journey-actions-mock.ts`.
 */
createRoot(document.getElementById("root")!).render(<OnboardingFlow />);

document.documentElement.dataset.hydrated = "true";
