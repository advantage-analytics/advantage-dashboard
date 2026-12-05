import { createRoot } from "react-dom/client";
import ErrorPage from "@/app/(auth)/error/page";
import { HarnessBoundary } from "./admin-team-harness-boundary";

/**
 * The auth `/error` page in a real browser, reading its `?error=` from the
 * address bar as it does in the app. `tests/auth-error-page-analytics.spec.ts`
 * bundles this.
 */
createRoot(document.getElementById("root")!).render(
  <HarnessBoundary>
    <ErrorPage />
  </HarnessBoundary>,
);
document.documentElement.dataset.hydrated = "true";
