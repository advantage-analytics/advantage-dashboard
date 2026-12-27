import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { createLoader } from "./fixtures/vm-modules";

/**
 * The upload wizard's route skeleton — `team/upload/loading.tsx` (pinned) and
 * `matches/new/loading.tsx` (not). Offline: rendered to static markup and read
 * as text — what is asserted is the Carbon/DS contract, not pixels.
 *
 *   - one `role="status"`, labelled "Loading upload wizard"
 *   - the step it opens on: the indicator's index and count, and that step's
 *     title and lede as real text, from `STEP_CONFIG` via `stepHeading`
 *   - the pinned strip only on the pinned variant
 *   - every skeleton-token element is hidden and pulses motion-safe
 *   - nothing interactive, no hex colour
 */

type Heading = { title: string; description: string };

const loader = createLoader();
const { UploadWizardPending } = loader.load(
  "src/components/dashboard/loading/upload-wizard-pending.tsx",
) as {
  UploadWizardPending: React.ComponentType<{
    pinned: boolean;
    kind?: "import" | "processing";
  }>;
};
const { STEP_CONFIG, STEP_CONFIG_PROCESSING, STEP_ORDER_BY_KIND } = loader.load(
  "src/components/dashboard/matches/new-match-wizard/types.ts",
) as {
  STEP_CONFIG: Record<string, Heading>;
  STEP_CONFIG_PROCESSING: Record<string, Partial<Heading>>;
  STEP_ORDER_BY_KIND: Record<string, string[]>;
};

function render(pinned: boolean) {
  return renderToStaticMarkup(
    React.createElement(UploadWizardPending, { pinned }),
  );
}

/** Text as React escapes it into markup. */
function escaped(text: string) {
  return text.replace(/&/g, "&amp;").replace(/'/g, "&#x27;");
}

const VARIANTS = [
  { name: "pinned", pinned: true, step: "file" },
  { name: "unpinned", pinned: false, step: "provider" },
] as const;

const PINNED_STRIP =
  "h-9 shrink-0 items-center gap-2 border-b border-[var(--border-hairline)] bg-[var(--surface-subtle)]";

for (const { name, pinned, step } of VARIANTS) {
  const html = render(pinned);
  const order = STEP_ORDER_BY_KIND.processing;
  const index = order.indexOf(step);
  const heading = { ...STEP_CONFIG[step], ...STEP_CONFIG_PROCESSING[step] };

  test.describe(name, () => {
    test("one loading status, labelled for the wizard", () => {
      expect(html.match(/role="status"/g)?.length).toBe(1);
      expect(html).toContain(
        'role="status" aria-label="Loading upload wizard"',
      );
    });

    test(`opens on the ${step} step: indicator, eyebrow, title and lede`, () => {
      expect(html).toContain(`aria-valuenow="${index + 1}"`);
      expect(html).toContain(`aria-valuemax="${order.length}"`);
      // React may or may not split the text node with `<!-- -->` markers.
      expect(html.replace(/<!-- -->/g, "")).toContain(
        `>Step ${index + 1} of ${order.length}</span>`,
      );
      expect(html).toMatch(
        new RegExp(
          `<h1[^>]*>${escaped(heading.title).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</h1>`,
        ),
      );
      expect(html).toContain(escaped(heading.description));
    });

    test("the pinned strip is drawn only when pinned", () => {
      expect(html.includes(PINNED_STRIP)).toBe(pinned);
    });

    test("WizardShell's column and 64px hairline footer", () => {
      expect(html).toContain(
        "mx-auto w-full max-w-[784px] px-8 xl:max-w-[832px] xl:px-14 pt-16 pb-24",
      );
      expect(html).toContain(
        "sticky bottom-0 z-10 mt-auto border-t border-[var(--border-hairline)]",
      );
      expect(html).toContain("flex h-16 items-center gap-4");
    });

    test("nothing is interactive and no colour is a hex", () => {
      expect(html).not.toContain("<button");
      expect(html).not.toContain("<a ");
      expect(html).not.toContain("<input");
      expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    });

    test("every skeleton element is hidden and pulses motion-safe", () => {
      const VOID = new Set(["br", "hr", "img", "input", "meta", "link"]);
      const stack: boolean[] = [];
      let skeletons = 0;
      for (const match of html.matchAll(
        /<(\/?)([a-zA-Z0-9]+)([^>]*?)(\/?)>/g,
      )) {
        const [, closing, tag, attrs, selfClosing] = match;
        if (closing) {
          stack.pop();
          continue;
        }
        const hidden = /aria-hidden="true"/.test(attrs);
        const underHidden = stack.includes(true);
        if (attrs.includes("data-pending-bar")) {
          skeletons++;
          expect(underHidden, attrs).toBe(true);
          expect(attrs).toContain("motion-safe:animate-pulse");
        }
        if (!selfClosing && !VOID.has(tag)) stack.push(hidden);
      }
      expect(skeletons).toBeGreaterThan(8);
      expect(html).not.toMatch(/(?<!motion-safe:)\banimate-pulse\b/);
    });
  });
}

test("the two variants open on different steps", () => {
  expect(render(true)).toContain(escaped(STEP_CONFIG_PROCESSING.file.title!));
  expect(render(false)).toContain(escaped(STEP_CONFIG.provider.title));
});

test("a wizard opening on an import counts its three steps and holds its note", () => {
  const video = render(false);
  const html = renderToStaticMarkup(
    React.createElement(UploadWizardPending, { pinned: false, kind: "import" }),
  );
  const count = STEP_ORDER_BY_KIND.import.length;
  expect(count).toBe(3);
  expect(html.replace(/<!-- -->/g, "")).toContain(`>Step 1 of ${count}</span>`);
  expect(html).toContain(`aria-valuemax="${count}"`);
  // `noteStripCls`, the strip the page draws under Source for an import.
  expect(html).toContain("bg-[var(--surface-subtle)] px-3 py-2.5");
  expect(video).not.toContain("bg-[var(--surface-subtle)] px-3 py-2.5");
});

test("the new-match route opens on the link's source, else the onboarding answer", () => {
  let query = "";
  let recordingSource: string | null = null;
  let available: object[] = [{ kind: "personal" }];
  const at = createLoader({
    stubs: {
      "next/navigation": { useSearchParams: () => new URLSearchParams(query) },
      "@/components/dashboard/workspace-provider": {
        useOptionalWorkspace: () => ({
          viewer: { recordingSource },
          active: available[0],
          available,
        }),
      },
    },
  });
  const { NewMatchPending } = at.load(
    "src/components/dashboard/loading/new-match-pending.tsx",
  ) as { NewMatchPending: React.ComponentType };
  const draw = () => renderToStaticMarkup(React.createElement(NewMatchPending));
  const steps = (q: string, answer: string | null) => {
    query = q;
    recordingSource = answer;
    const html = draw();
    return Number(/aria-valuemax="(\d+)"/.exec(html)?.[1]);
  };
  expect(steps("", null)).toBe(4);
  expect(steps("", "video")).toBe(4);
  expect(steps("", "swing-vision")).toBe(3);
  expect(steps("source=swing-vision", "video")).toBe(3);
  expect(steps("source=splitstep", "swing-vision")).toBe(4);
  // These bring a source only the server has read.
  expect(steps("draft=d1", "swing-vision")).toBe(4);

  // The hours a video spends sit in the footer; an import spends none.
  query = "";
  recordingSource = "video";
  expect(draw()).toContain("data-hours-pending");
  recordingSource = "swing-vision";
  expect(draw()).not.toContain("data-hours-pending");

  // The first two rows end in what the viewer's workspaces give them.
  const team = { kind: "team", role: "coach", uploadPolicy: "staff" };
  const count = (part: string) => draw().split(part).length - 1;
  const down = "lucide-chevron-down";
  expect(count("lucide-chevrons-up-down")).toBe(0);
  expect(count(down)).toBe(2);
  expect(count("w-[131px]")).toBe(0);
  available = [{ kind: "personal" }, team];
  expect(count("lucide-chevrons-up-down")).toBe(1);
  expect(count(down)).toBe(2);
  expect(count("w-[131px]")).toBe(1);
  available = [team, { kind: "personal" }];
  expect(count(down)).toBe(3);
  expect(count("w-[131px]")).toBe(0);
});
