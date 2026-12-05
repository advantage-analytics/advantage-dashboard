import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import { INSIGHT_MODEL, anthropicRequestBody } from "@/lib/llm/adapter";

/**
 * The insight routes never run on the Anthropic path's default model: each
 * writes a short claim from figures it is handed, and the default is the
 * most expensive one.
 */

const ROUTES = ["home-insight", "team-insight", "player-insight"];

test("the insight model is a Claude id, so the Gemini path ignores it", () => {
  expect(INSIGHT_MODEL).toMatch(/^claude-/);
  expect(INSIGHT_MODEL).not.toContain("opus");
});

for (const route of ROUTES) {
  test(`/api/${route} asks for the insight model on every model call`, () => {
    const source = readFileSync(`src/app/api/${route}/route.ts`, "utf8");
    expect(source.match(/await getLLMStream\(/g)).toHaveLength(1);
    expect(source.match(/model: INSIGHT_MODEL/g)).toHaveLength(1);
  });
}

test("the request carries nothing the insight model refuses", () => {
  const body = anthropicRequestBody(
    "system",
    [{ role: "user", content: "Generate my performance insight." }],
    { model: INSIGHT_MODEL },
  );
  expect(body.model).toBe(INSIGHT_MODEL);
  expect(body).not.toHaveProperty("temperature");
});
