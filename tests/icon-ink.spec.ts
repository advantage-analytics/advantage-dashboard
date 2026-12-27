import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";
import ts from "typescript";

/**
 * No icon in a see-through colour (SKILL.md, Icons). A glyph is several lines;
 * with an alpha colour each shows through the next and every crossing turns
 * brighter. The colour is read off the icon, or the nearest element around it
 * in the same file that sets one.
 */

/** Icons that were there before the rule (2026-12-26), by file. Only shrink. */
const BEFORE: Record<string, number> = {
  "app/design/admin-cleaning/court/court-variations.tsx": 1,
  "app/design/admin-cleaning/missing-shot/missing-shot-variations.tsx": 1,
  "components/admin/labels/label-black-mark.tsx": 1,
  "components/admin/labels/label-black-point-row.tsx": 1,
  "components/admin/labels/label-black-shot-row.tsx": 2,
  "components/admin/labels/label-court-panel.tsx": 2,
  "components/admin/labels/label-game-band.tsx": 2,
  "components/admin/labels/label-menu-unseen.tsx": 1,
  "components/admin/labels/label-place-court.tsx": 1,
  "components/admin/labels/label-point-menu.tsx": 1,
  "components/admin/labels/label-review-inline.tsx": 1,
  "components/admin/labels/label-start-score.tsx": 1,
  "components/admin/labels/label-upload-card.tsx": 1,
  "components/admin/labels/label-video.tsx": 1,
  "components/dashboard/billing/checkout-panel.tsx": 1,
  "components/dashboard/matches/match-detail/film/clean/clean-bar.tsx": 1,
  "components/dashboard/matches/match-detail/film/clean/clean-point-list.tsx": 5,
  "components/dashboard/matches/match-detail/film/clean/clean-scoring-strip.tsx": 1,
  "components/dashboard/matches/match-detail/film/film-fullscreen.tsx": 1,
  "components/dashboard/matches/match-detail/film/point-error-tags.tsx": 1,
};

const COLOUR =
  /(?:^|\s)(?:\S+:)?text-(white|black|current|inherit|\[[^\]\s]+\]|[a-z]+-\d{2,3})(\/\S+)?(?=\s|$)/g;
const isColour = (value: string) =>
  !/^\[\d/.test(value) && !/^\[length/.test(value);
const seeThrough = (value: string, alpha: string | undefined) =>
  (alpha !== undefined && alpha !== "/100") ||
  /rgba\(|hsla\(|\/_?0?\.\d|#[0-9a-f]{8}\b/i.test(value);

/** The colours a `className` sets, each with whether it is see-through. */
function colours(element: ts.JsxOpeningLikeElement): boolean[] {
  const found: boolean[] = [];
  const read = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node)) {
      for (const [, value, alpha] of node.text.matchAll(COLOUR)) {
        if (isColour(value)) found.push(seeThrough(value, alpha));
      }
    }
    ts.forEachChild(node, read);
  };
  for (const attribute of element.attributes.properties) {
    if (
      ts.isJsxAttribute(attribute) &&
      attribute.name.getText() === "className"
    ) {
      read(attribute);
    }
  }
  return found;
}

function seeThroughIcons(source: string): number[] {
  const file = ts.createSourceFile(
    "file.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const icons = new Set<string>();
  for (const node of file.statements) {
    if (
      ts.isImportDeclaration(node) &&
      (node.moduleSpecifier as ts.StringLiteral).text === "lucide-react" &&
      node.importClause?.namedBindings &&
      ts.isNamedImports(node.importClause.namedBindings)
    ) {
      for (const name of node.importClause.namedBindings.elements) {
        icons.add(name.name.text);
      }
    }
  }
  const lines: number[] = [];
  const visit = (node: ts.Node) => {
    if (
      (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
      icons.has(node.tagName.getText())
    ) {
      for (let at: ts.Node | undefined = node; at; at = at.parent) {
        const element = ts.isJsxElement(at)
          ? at.openingElement
          : ts.isJsxSelfClosingElement(at)
            ? at
            : null;
        const inks = element ? colours(element) : [];
        if (inks.length === 0) continue;
        if (inks.includes(true)) {
          lines.push(
            file.getLineAndCharacterOfPosition(node.getStart()).line + 1,
          );
        }
        break;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return lines;
}

test.describe("icons are never see-through", () => {
  const icon = 'import { Redo2 } from "lucide-react";\n';

  test("the check catches a direct and an inherited one", () => {
    const bad = [
      '<Redo2 className="size-3 text-white/45" />',
      '<button className="flex text-white/70"><Redo2 /></button>',
      '<button className={cn("flex", off && "text-[rgba(0,0,0,0.4)]")}><Redo2 /></button>',
    ];
    for (const jsx of bad) {
      expect(seeThroughIcons(`${icon}const x = ${jsx};`), jsx).toHaveLength(1);
    }
    const good = [
      '<Redo2 className="text-white opacity-45" />',
      '<p className="text-white/45"><Redo2 className="text-white opacity-45" />Redo</p>',
      '<p className="text-white/45">Redo</p>',
      '<Redo2 className="text-[11px] text-[var(--ink-500)]" />',
    ];
    for (const jsx of good) {
      expect(seeThroughIcons(`${icon}const x = ${jsx};`), jsx).toHaveLength(0);
    }
  });

  test("no new one in src", () => {
    const root = path.resolve(__dirname, "../src");
    const found: Record<string, number> = {};
    const lines: string[] = [];
    for (const name of readdirSync(root, { recursive: true }) as string[]) {
      if (!name.endsWith(".tsx")) continue;
      const source = readFileSync(path.join(root, name), "utf8");
      if (!source.includes('"lucide-react"')) continue;
      const at = seeThroughIcons(source);
      if (at.length === 0) continue;
      found[name] = at.length;
      lines.push(`${name}:${at.join(",")}`);
    }
    // More than before is a new one; fewer means lower the number above.
    expect(found, lines.join("\n")).toEqual(BEFORE);
  });
});
