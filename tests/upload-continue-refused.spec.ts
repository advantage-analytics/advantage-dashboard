import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";

import { createLoader } from "./fixtures/vm-modules";
import { uploadWizardHarness } from "./fixtures/upload-wizard-hook";

/**
 * `upload_continue_refused` — a press on an AWAKE Continue that the handler
 * swallowed. On 2026-12-31 a team coach switched to his team, opened the
 * upload wizard, chose a source and pressed Continue: a dead click, nothing
 * on screen, and he left 12 s later. `upload_continue_blocked` only hears the
 * sleeping button, and `handleProviderContinue` / `handleFileContinue` return
 * without a word on an eligibility reading not yet obtained (`retryable`), so
 * nothing said which reading held him. These pin what that return now sends,
 * and that nothing on screen changed.
 */

const HOOK =
  "src/components/dashboard/matches/new-match-wizard/useUploadMatchWizard.ts";

test("a retryable refusal on step 1 is recorded, and the screen stays as it was", async () => {
  const h = uploadWizardHarness({ team: true, rosterError: "boom" });
  await h.flush();
  h.current.whoPlayed.choose({
    kind: "roster",
    playerId: "athlete",
    name: "Player athlete",
  });
  h.render();
  expect(h.current.eligibility).toMatchObject({
    ok: false,
    reason: "roster-unknown",
    retryable: true,
  });

  h.current.handleProviderContinue();
  h.render();

  // Behaviour unchanged: no step, no error sentence.
  expect(h.current.step).toBe("provider");
  expect(h.current.error).toBeNull();
  expect(h.continueRefusals).toEqual([
    { step: "provider", reason: "roster-unknown", provider: "swing-vision" },
  ]);
  // The reason slug and the source — never the player picked.
  const sent = JSON.stringify(h.continueRefusals);
  expect(sent).not.toContain('athlete"');
  expect(sent).not.toContain("Player athlete");
});

test("every press is sent, so repeated dead clicks count", async () => {
  const h = uploadWizardHarness({ team: true, rosterError: "boom" });
  await h.flush();
  h.current.whoPlayed.choose({
    kind: "roster",
    playerId: "athlete",
    name: "Player athlete",
  });
  h.render();
  h.current.handleProviderContinue();
  h.current.handleProviderContinue();
  expect(h.continueRefusals).toHaveLength(2);
});

test("a decided refusal shows its sentence and is not sent", async () => {
  // A team match with nobody chosen: `athlete-required`, retryable false.
  const h = uploadWizardHarness({ team: true });
  await h.flush();
  expect(h.current.eligibility).toMatchObject({
    ok: false,
    retryable: false,
  });
  h.current.handleProviderContinue();
  h.render();
  expect(h.current.error).not.toBeNull();
  expect(h.continueRefusals).toEqual([]);
});

test("a pass advances and sends nothing", async () => {
  const h = uploadWizardHarness();
  await h.flush();
  h.current.handleProviderContinue();
  h.render();
  expect(h.current.step).not.toBe("provider");
  expect(h.continueRefusals).toEqual([]);
});

test("the file step's silent return is recorded the same way", () => {
  const hook = readFileSync(resolve(__dirname, "..", HOOK), "utf8");
  const start = hook.indexOf("const handleFileContinue = useCallback(");
  expect(start).toBeGreaterThan(-1);
  const body = hook.slice(start, hook.indexOf("}, [", start));
  expect(body).toMatch(
    /if \(!eligibility\.retryable\) setError\(eligibility\.message\);\s*else if \(!admin\)\s*trackContinueRefused\(step, eligibility\.reason, selectedProvider\);/,
  );
});

test("the helper sends the step, the reason slug, retryable and the source", () => {
  const captures: { event: string; properties: unknown }[] = [];
  const loader = createLoader({
    stubs: {
      "posthog-js": {
        __esModule: true,
        default: {
          capture: (event: string, properties: unknown) =>
            captures.push({ event, properties }),
        },
      },
      "@/lib/posthog-client": { isPostHogConfigured: true },
    },
  });
  const mod = loader.load(
    "src/components/dashboard/matches/new-match-wizard/upload-analytics.ts",
  ) as {
    trackContinueRefused: (
      step: string,
      reason: string,
      provider: string | null,
    ) => void;
  };
  mod.trackContinueRefused("provider", "approval-unknown", "splitstep");
  expect(captures).toEqual([
    {
      event: "upload_continue_refused",
      properties: {
        step: "provider",
        reason: "approval-unknown",
        retryable: true,
        provider: "splitstep",
      },
    },
  ]);
  const map = readFileSync(
    resolve(__dirname, "../src/lib/analytics.ts"),
    "utf8",
  );
  // A slug from the contract's closed set, never a value typed or picked.
  expect(map).toMatch(
    /upload_continue_refused: \{\s*step: string;\s*reason: UploadIneligibilityReason;\s*retryable: true;\s*provider: string \| null;\s*\};/,
  );
});
