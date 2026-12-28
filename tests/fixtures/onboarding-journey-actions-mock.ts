/**
 * `src/app/onboarding/actions.ts` for the onboarding journey harness.
 *
 * The real actions write the signed-in user's row and then redirect on the
 * server. Here every call lands in `window.__onboardingCalls`, so a spec can
 * read exactly what the flow would have sent, and a success moves the address
 * to `/dashboard` the way the redirect would. `?answer=refused` makes the
 * write fail with a sentence instead. Nothing here reaches a network.
 *
 * Where a finished player really lands (the wizard, the sample tour, a plan
 * picked before signing up) is the server's decision and is not modelled:
 * `onboarding-flow-browser.spec.ts` runs the real action against a database.
 */
export type OnboardingCall = {
  action: "finishOnboarding" | "finishGuardianOnboarding" | "saveNameThenJoin";
  input: Record<string, unknown>;
};

declare global {
  interface Window {
    __onboardingCalls?: OnboardingCall[];
  }
}

export const REFUSED_SENTENCE = "We couldn't save that. Try again.";

function answer(
  action: OnboardingCall["action"],
  input: Record<string, unknown>,
): { ok: false; error: string } | undefined {
  (window.__onboardingCalls ??= []).push({ action, input });
  const refused =
    new URLSearchParams(window.location.search).get("answer") === "refused";
  if (refused) return { ok: false, error: REFUSED_SENTENCE };
  window.history.pushState({}, "", "/dashboard");
  return undefined;
}

export async function finishOnboarding(input: Record<string, unknown>) {
  return answer("finishOnboarding", input);
}

export async function finishGuardianOnboarding(input: Record<string, unknown>) {
  return answer("finishGuardianOnboarding", input);
}

export async function saveNameThenJoin(input: Record<string, unknown>) {
  return answer("saveNameThenJoin", input);
}
