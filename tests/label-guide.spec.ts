import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { shortcutGroupsFor } from "@/components/admin/labels/label-shortcuts";

/** The guide is the labeller's: their sheet, without the admin-only keys. */
const LABEL_SHORTCUT_GROUPS = shortcutGroupsFor("labeller");
import {
  GUIDE_CHANGE_GROUPS,
  GUIDE_QUESTION_GROUPS,
  GUIDE_RULES,
  GUIDE_SECTIONS,
  GUIDE_STEPS,
  GUIDE_VERSION,
} from "@/lib/labels/guide-content";
import { createLoader } from "./fixtures/vm-modules";

/**
 * `/label/guide` (T9): the guide's content component rendered offline, and
 * the page module's imports read from source. No database, no server.
 */

const ROOT = path.resolve(__dirname, "..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

/** Markup text with the entities React escapes put back. */
function decode(html: string): string {
  return html
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

// Through the vm loader: Playwright's own transform turns the JSX of an
// imported `.tsx` into its component-testing shape, which React rejects.
const { LabelGuide } = createLoader().load(
  "src/components/label/label-guide.tsx",
) as { LabelGuide: React.ComponentType };

const markup = decode(renderToStaticMarkup(React.createElement(LabelGuide)));

/** The markup of one `<section id>`. */
function part(id: string): string {
  const match = markup.match(
    new RegExp(`<section id="${id}"[^>]*>([\\s\\S]*?)</section>`),
  );
  expect(match, `section #${id}`).not.toBeNull();
  return match![1];
}

const h3s = (html: string) =>
  [...html.matchAll(/<h3[^>]*>([^<]*)<\/h3>/g)].map((m) => m[1]);

const questions = GUIDE_QUESTION_GROUPS.flatMap((group) => group.items);
const changes = GUIDE_CHANGE_GROUPS.flatMap((group) => group.rows);
/** Every shortcut as its keys, space between: "⌘ enter". */
const SHORTCUTS = LABEL_SHORTCUT_GROUPS.flatMap((group) =>
  group.items.map((item) => item.keys.join(" ")),
);

test.describe("LabelGuide", () => {
  test("prints the day it was last changed", () => {
    expect(GUIDE_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(markup).toContain(`data-guide-version="${GUIDE_VERSION}"`);
    expect(markup).toMatch(/Updated [A-Z][a-z]{2} \d{1,2}, \d{4}/);
  });

  test("opens on the steps, and the contents list links every section", () => {
    const ids = [...markup.matchAll(/<section id="([^"]*)"/g)].map((m) => m[1]);
    expect(ids).toEqual(Object.values(GUIDE_SECTIONS).map((s) => s.id));
    expect(ids[0]).toBe("steps");
    const links = [...markup.matchAll(/href="#([^"]*)"/g)].map((m) => m[1]);
    expect(links).toEqual(ids);
  });

  test("the steps run from the games to Publish", () => {
    expect(h3s(part("steps"))).toEqual([
      "Fix the games",
      "Check every point, in order",
      "Answer its flags as you go",
      "Go back to what’s left",
      "Mark its error as you go",
      "Publish",
    ]);
    expect(part("steps")).toContain(
      "The match is done when every point is checked, every flag is answered, every error is marked and the score matches.",
    );
    expect(GUIDE_STEPS.at(-1)!.body).toContain(
      "at the bottom of the point list",
    );
    expect(markup).not.toMatch(/submit/i);
  });

  test("the three rules, verbatim", () => {
    expect(GUIDE_RULES).toEqual([
      "Never delete a rally. If you’re unsure, it’s a point.",
      "Only place a landing when the console asks, or when it’s clearly wrong.",
      "If you can’t work a flag out, leave it. You can still publish.",
    ]);
    for (const rule of GUIDE_RULES) expect(part("rules")).toContain(rule);
  });

  test("each question is drawn, with nothing in it to press", () => {
    const html = part("questions");
    expect(html).not.toContain("<button");
    for (const question of questions) {
      expect(html).toContain(question.title);
      expect(html).toContain(question.means);
    }
  });

  test("the questions and menu rows are the console's own words", () => {
    // Hand-written here, so a row renamed there would leave the guide naming
    // one that no longer exists. A number, player or score is filled in.
    const source = [
      "src/components/admin/labels/label-black-point-row.tsx",
      "src/components/admin/labels/label-black-shot-row.tsx",
      "src/components/admin/labels/label-black-mark.tsx",
      "src/components/admin/labels/label-game-band.tsx",
      "src/components/admin/labels/label-game-underflow.tsx",
      "src/components/admin/labels/label-point-menu.tsx",
      "src/components/admin/labels/label-start-score.tsx",
      "src/lib/services/labels/game-shift.ts",
      "src/lib/services/labels/marks-copy.ts",
    ]
      .map(read)
      .join("\n");
    const written = (words: string) =>
      new RegExp(
        words
          .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
          .replace(/30–40|\b(Near|Far|\d)\b(?!–)(?<!–\d)/g, "\\$\\{[^`]*?\\}"),
      );
    for (const words of [
      ...questions.flatMap((q) => [q.title, ...q.answers.map((a) => a.label)]),
      ...changes.flatMap((row) => row.menu ?? []),
    ]) {
      expect(source, words).toMatch(written(words));
    }
  });

  test("every key the guide names is one of the console's", () => {
    const named = [
      ...[...markup.matchAll(/data-guide-inline-keys="([^"]*)"/g)].map(
        (m) => m[1],
      ),
      ...changes.flatMap((row) => row.keys ?? []),
    ];
    expect(named).toEqual(expect.arrayContaining(["]", "⌘ enter", "C"]));
    for (const keys of named) {
      // "Hold Shift while you click" is the sheet's ⇧ click.
      expect(SHORTCUTS).toContain(keys === "Shift" ? "⇧ click" : keys);
    }
  });

  test("Shortcuts is generated from LABEL_SHORTCUT_GROUPS", () => {
    const html = part("shortcuts");
    const rendered = [...html.matchAll(/data-guide-keys="([^"]*)"/g)].map(
      (m) => m[1],
    );
    expect(rendered).toEqual(SHORTCUTS.map((keys) => keys.replaceAll(" ", "")));
    // The shot kinds are an admin's keys: never in a labeller's guide.
    // (L stays: it is a labeller's let as well as an admin's lob.)
    for (const key of ["G", "P"]) {
      expect(rendered).not.toContain(key);
    }
    for (const group of LABEL_SHORTCUT_GROUPS) {
      expect(html).toContain(`data-guide-shortcut-group="${group.label}"`);
    }
  });

  test("links nowhere under /admin", () => {
    expect(markup).not.toMatch(/href="[^"]*\/admin/);
    expect(markup).not.toContain("/admin");
  });
});

test.describe("/label/guide page module", () => {
  test("imports nothing from admin-guard beyond the layout's own gate", () => {
    const page = read("src/app/label/guide/page.tsx");
    const imports = [
      ...page.matchAll(
        /import\s*\{([^}]*)\}\s*from\s*["']@\/lib\/services\/programs\/admin-guard["']/g,
      ),
    ].flatMap((m) =>
      m[1]
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean),
    );
    expect(
      imports.every((name) => name === "requireLabelViewerOrNotFound"),
    ).toBe(true);
    // No default or namespace import that could reach the rest.
    expect(page).not.toMatch(
      /import\s+(\*\s+as\s+\w+|\w+)\s+from\s*["'][^"']*admin-guard["']/,
    );
    // The layout supplies the same gate the page re-runs.
    expect(read("src/app/label/layout.tsx")).toContain(
      "requireLabelViewerOrNotFound",
    );
  });

  test("the content and its words import no admin-guard at all", () => {
    for (const file of [
      "src/components/label/label-guide.tsx",
      "src/components/label/label-guide-question.tsx",
      "src/lib/labels/guide-content.ts",
    ]) {
      expect(read(file)).not.toContain("admin-guard");
    }
  });
});
