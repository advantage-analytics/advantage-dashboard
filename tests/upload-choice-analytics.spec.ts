import { expect, test } from "@playwright/test";

import { uploadWizardHarness } from "./fixtures/upload-wizard-hook";

/**
 * `upload_choice_changed` — step 1 of the upload wizard says what was tried.
 *
 * Visitors open /dashboard/matches/new and leave from step 1 without a trace
 * of what they changed there: `upload_step_viewed` marks a source change only,
 * and `upload_format_selected` cannot fire in practice (Singles is the
 * default and Doubles is a disabled "Coming soon" row). Each step-1 field now
 * sends its new answer as an enum through `trackUploadChoiceChanged()`.
 *
 * Runs the real hook through `uploadWizardHarness` (a VM — no DOM, no
 * network, no database), with the analytics helper recording its calls.
 */

test("a source change sends the provider id it now holds", () => {
  const h = uploadWizardHarness();
  h.current.handleProviderSelect("splitstep");
  h.render();
  expect(h.choiceEvents).toEqual([
    { field: "source", value: "splitstep", provider: "splitstep" },
  ]);
});

test("a cleared source sends none, never the raw argument", () => {
  const h = uploadWizardHarness();
  h.current.handleProviderSelect(null);
  h.render();
  expect(h.choiceEvents).toEqual([
    { field: "source", value: "none", provider: null },
  ]);
});

test("a format change sends the format", () => {
  const h = uploadWizardHarness();
  h.current.handleDisciplineSelect("doubles");
  h.render();
  expect(h.choiceEvents).toEqual([
    { field: "format", value: "doubles", provider: "swing-vision" },
  ]);
});

test("a For pick sends the kind of subject, never the player's id or name", () => {
  const h = uploadWizardHarness({ team: true });
  h.current.whoPlayed.choose({
    kind: "roster",
    playerId: "athlete",
    name: "Player athlete",
  });
  h.render();
  expect(h.choiceEvents).toEqual([
    { field: "for", value: "roster", provider: "swing-vision" },
  ]);
  const sent = JSON.stringify(h.choiceEvents);
  expect(sent).not.toContain('athlete"');
  expect(sent).not.toContain("Player athlete");
});

test("a workspace switch on step 1 sends its kind once, never its id or name", async () => {
  const h = uploadWizardHarness({ team: true });
  await h.flush();
  expect(h.choiceEvents).toEqual([]);

  h.workspace.active = {
    ...h.workspace.active,
    id: "team-b",
    name: "Team B",
  };
  h.render();
  await h.flush();
  h.render();

  expect(h.choiceEvents).toEqual([
    { field: "workspace", value: "team", provider: "swing-vision" },
  ]);
  const sent = JSON.stringify(h.choiceEvents);
  expect(sent).not.toContain("team-b");
  expect(sent).not.toContain("Team B");
});

test("re-picking the For answer already standing sends nothing more", () => {
  const h = uploadWizardHarness({ team: true });
  const athlete = {
    kind: "roster" as const,
    playerId: "athlete",
    name: "Player athlete",
  };
  h.current.whoPlayed.choose(athlete);
  h.render();
  h.current.whoPlayed.choose(athlete);
  h.render();
  h.current.whoPlayed.choose({
    kind: "roster",
    playerId: "first",
    name: "Player first",
  });
  h.render();
  expect(h.choiceEvents).toEqual([
    { field: "for", value: "roster", provider: "swing-vision" },
    { field: "for", value: "roster", provider: "swing-vision" },
  ]);
});
