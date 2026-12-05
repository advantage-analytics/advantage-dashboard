import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { createLoader } from "./fixtures/vm-modules";

/**
 * T15 — the Scouting choice on wizard step 1 (design frames 1a and 1b).
 *
 * `SourceStepContent` renders FOR REAL through `createLoader()`, with the
 * real `RosterMenu`, `float-menu` and `you-pill`. Only the runtime-only
 * pieces are stubbed: icons render as `data-icon` markers, the popover
 * renders its menu inline and tagged, and the workspace context is handed
 * in. `scoutingOffered` is
 * computed by the real `scoutingSubjectOffered()`, exactly as the hook does,
 * so a role the offer hides is a role whose menu has no Scouting section.
 *
 * `SubjectBar` renders for real too: the bar on steps 2–4 must say Scouting,
 * not nothing (it rendered nothing for a non-roster subject before T15).
 */

const WIZARD = "src/components/dashboard/matches/new-match-wizard";

interface Ctx {
  active: Record<string, unknown>;
  available: Record<string, unknown>[];
  viewer: Record<string, unknown>;
}
let context: Ctx;

// Icons render as a marked span, so the glyph a slot was given is readable
// by name rather than by Lucide's SVG class.
const icons = new Proxy(
  {},
  {
    get: (_t, name: string) =>
      function Icon(props: Record<string, unknown>) {
        const { children: _children, ...rest } = props;
        void _children;
        return React.createElement("span", { ...rest, "data-icon": name });
      },
  },
);

const loader = createLoader({
  stubs: {
    "lucide-react": icons,
    "@/components/ui/popover": {
      Popover: ({ children }: { children: React.ReactNode }) =>
        React.createElement(React.Fragment, null, children),
      PopoverTrigger: ({ children }: { children: React.ReactNode }) => children,
      PopoverContent: ({
        children,
        ...rest
      }: {
        children: React.ReactNode;
        "aria-label"?: string;
      }) =>
        React.createElement(
          React.Fragment,
          null,
          React.createElement(
            "div",
            { "data-menu": rest["aria-label"] ?? "workspace" },
            children,
          ),
          React.createElement("i", { "data-menu-end": "" }),
        ),
    },
    "@/components/dashboard/workspace-provider": {
      useWorkspace: () => context,
    },
    "@/lib/workspace/actions": { setActiveWorkspaceInPlace: async () => true },
    // `__esModule`, or the transpiled default import wraps it a second time.
    "next/link": {
      __esModule: true,
      default: ({
        children,
        ...rest
      }: { children: React.ReactNode } & Record<string, unknown>) =>
        React.createElement("a", rest, children),
    },
    "@/components/ui/person-avatar": {
      PersonAvatar: () =>
        React.createElement("span", { "data-person-avatar": "" }),
    },
    "@/components/dashboard/workspace-mark": {
      WorkspaceMark: () =>
        React.createElement("span", { "data-workspace-mark": "" }),
    },
  },
});

const { SourceStepContent } = loader.load(
  `${WIZARD}/SourceStepContent.tsx`,
) as { SourceStepContent: React.ComponentType<Record<string, unknown>> };
const { SubjectBar } = loader.load(`${WIZARD}/SubjectBar.tsx`) as {
  SubjectBar: React.ComponentType<Record<string, unknown>>;
};
const { scoutingSubjectOffered } = loader.load(
  `${WIZARD}/subject-eligibility.ts`,
) as {
  scoutingSubjectOffered: (w: Record<string, unknown>) => boolean;
};

function team(role: string): Record<string, unknown> {
  return {
    id: "p-zz",
    kind: "team",
    name: "ZZ Test Program",
    team: "mens",
    orgType: "college",
    timeZone: "UTC",
    role,
    mark: "Z",
    canSubmitVideo: true,
    programStatus: "active",
    playersCanUpload: true,
    uploadPolicy: "everyone",
    memberUploadEnabled: true,
    myPlayerId: null,
  };
}

const VIEWER = {
  id: "u-viewer",
  name: "Giacomo Revelli",
  initials: "GR",
  email: "giacomo@example.com",
};

const ROSTER = [
  {
    playerId: "pp-avery",
    userId: null,
    name: "Avery Zzseed",
    ladderPosition: null,
    classYear: null,
    email: null,
    managedBy: "coach",
    invitedEmail: null,
  },
];

function renderStep(role: string, subject: unknown = null) {
  const workspace = team(role);
  context = { active: workspace, available: [workspace], viewer: VIEWER };
  return renderToStaticMarkup(
    React.createElement(SourceStepContent, {
      selectedProvider: "splitstep",
      onProviderSelect: () => {},
      discipline: "singles",
      onDisciplineSelect: () => {},
      whoPlayed: {
        required: true,
        roster: ROSTER,
        loadFailed: false,
        uploaderName: VIEWER.name,
        subject,
        // What the hook hands over: the real offer, for this role.
        scoutingOffered: scoutingSubjectOffered(workspace),
        choose: () => {},
      },
    }),
  );
}

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

/** The For menu's markup alone. */
function forMenu(html: string): string {
  const marker = 'data-menu="Who played this match"';
  const start = html.indexOf(marker);
  expect(start, "the For menu is rendered").toBeGreaterThan(-1);
  const end = html.indexOf("data-menu-end", start);
  return html.slice(start, end);
}

/** The For field's trigger — the chosen state, as the closed field draws it. */
function forTrigger(html: string): string {
  const start = html.indexOf('aria-label="For:');
  expect(start, "the For trigger names a subject").toBeGreaterThan(-1);
  return html.slice(start, html.indexOf("</button>", start));
}

test.describe("the For menu's Scouting section", () => {
  for (const role of ["owner", "coach", "staff"]) {
    test(`${role}: a "Scouting · Staff only" section after the roster, with the binoculars row`, () => {
      const menu = forMenu(renderStep(role));
      const section = menu.slice(menu.indexOf('data-menu-section="scouting"'));
      expect(menu).toContain('data-menu-section="scouting"');
      expect(text(section)).toContain("Scouting · Staff only");
      expect(text(section)).toContain("Scout two other players");
      expect(text(section)).toContain(
        "Neither is on your roster · Film for opponent scouting",
      );
      expect(section).toContain('data-icon="Binoculars"');
      expect(section).toContain('role="option"');
      // After the roster, as frame 1a draws it.
      expect(menu.indexOf("Avery Zzseed")).toBeLessThan(
        menu.indexOf("Scouting · Staff only"),
      );
      // Nothing is chosen yet, so the row carries no check.
      expect(section).toContain('aria-selected="false"');
    });
  }

  test("player: the menu has no Scouting section and no Scouting row", () => {
    const menu = forMenu(renderStep("player"));
    expect(menu).toContain("Avery Zzseed");
    expect(menu).not.toContain('data-menu-section="scouting"');
    expect(menu).not.toContain("Scouting");
    expect(menu).not.toContain("Scout two other players");
    expect(menu).not.toContain('data-icon="Binoculars"');
  });
});

test.describe("Scouting, chosen", () => {
  test("the For field shows Scouting with the binoculars in the avatar slot", () => {
    const html = renderStep("coach", { kind: "scouting" });
    const trigger = forTrigger(html);
    expect(trigger).toContain('aria-label="For: Scouting. Choose a player"');
    expect(trigger).toContain('data-icon="Binoculars"');
    expect(trigger).not.toContain("data-person-avatar");
    expect(text(trigger)).toContain("Scouting");
    expect(text(trigger)).toContain(
      "Two players not on your roster · Only ZZ Test Program's staff see it",
    );
    // Not drawn as "Myself": no You pill, no uploader name.
    expect(text(trigger)).not.toContain("You");
    expect(text(trigger)).not.toContain(VIEWER.name);
  });

  test("the menu marks the Scouting row as the chosen one, and no roster row", () => {
    const menu = forMenu(renderStep("coach", { kind: "scouting" }));
    const section = menu.slice(menu.indexOf('data-menu-section="scouting"'));
    expect(section).toContain('aria-selected="true"');
    expect(
      menu.slice(0, menu.indexOf('data-menu-section="scouting"')),
    ).not.toContain('aria-selected="true"');
  });
});

test.describe("SubjectBar, scouting", () => {
  test("reads For Scouting, the workspace, and Not scouting?", () => {
    const html = renderToStaticMarkup(
      React.createElement(SubjectBar, {
        subject: { kind: "scouting" },
        workspace: team("coach"),
        onNotSubject: () => {},
      }),
    );
    expect(html).not.toBe("");
    expect(html).toContain('data-icon="Binoculars"');
    const out = text(html);
    expect(out).toContain("For");
    expect(out).toContain("Scouting");
    expect(out).toContain("ZZ Test Program · M · Staff only");
    expect(out).toContain("Not scouting?");
    expect(out).not.toContain(VIEWER.name);
  });
});
