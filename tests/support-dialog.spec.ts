import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { createLoader } from "./fixtures/vm-modules";

/**
 * `SupportThreadDialog` (T7): "Message Advantage". Offline — Radix portals
 * draw nothing in a static render, so `RosterDialog` is swapped for a stub
 * that prints its title, description, body and footer, and the float
 * menu for one that prints its rows whether it is open or not. Everything
 * else is the real code.
 */

const DIALOG = "src/components/dashboard/support/support-thread-dialog.tsx";

function RosterDialogStub(props: {
  open: boolean;
  title: string;
  description: React.ReactNode;
  children: React.ReactNode;
  footer: React.ReactNode;
}) {
  return React.createElement(
    "div",
    { "data-dialog": "", "data-open": String(props.open) },
    React.createElement("h2", null, props.title),
    React.createElement("p", { "data-description": "" }, props.description),
    props.children,
    React.createElement("footer", null, props.footer),
  );
}

/** The menu's rows print beside its trigger, open or not. */
function FloatMenuStub(props: {
  trigger: React.ReactNode;
  children: React.ReactNode;
}) {
  return React.createElement(
    React.Fragment,
    null,
    props.trigger,
    React.createElement("div", { "data-menu": "" }, props.children),
  );
}

function FloatMenuItemStub(props: {
  label: string;
  description?: string;
  chosen?: boolean;
  icon?: React.ReactNode;
}) {
  return React.createElement(
    "div",
    { "data-row": props.label, "data-chosen": String(props.chosen) },
    props.icon,
    props.description,
  );
}

const loader = createLoader({
  stubs: {
    "@/components/dashboard/team/dialog-shell": {
      RosterDialog: RosterDialogStub,
    },
    "@/components/ui/float-menu": {
      FloatMenu: FloatMenuStub,
      FloatMenuItem: FloatMenuItemStub,
      FloatMenuLabel: (props: { children: React.ReactNode }) =>
        React.createElement("h4", null, props.children),
      FloatMenuDivider: () => React.createElement("hr"),
    },
  },
});

type Mod = {
  SupportThreadDialog: React.ComponentType<Record<string, unknown>>;
};
const mod = loader.load(DIALOG) as unknown as Mod;

const MATCHES = [
  {
    id: "m-9",
    label: "vs. Raphael Perot",
    shortLabel: "vs. Perot",
    isCurrent: true,
    dayLabel: "Nov 18",
    scoreText: "",
  },
  {
    id: "m-1",
    label: "vs. Rafael Nadal",
    shortLabel: "vs. Nadal",
    isCurrent: false,
    dayLabel: "Oct 10",
    scoreText: "6-7, 0-2",
  },
];

function render(props: Record<string, unknown>) {
  return renderToStaticMarkup(
    React.createElement(mod.SupportThreadDialog, {
      open: true,
      onOpenChange: () => {},
      onSend: async () => ({ ok: true }),
      isTeamWorkspace: false,
      now: new Date("2026-11-03T18:00:00Z"),
      timeZone: "UTC",
      ...props,
    }),
  );
}

const ready = (matches: unknown[]) => ({
  status: "ready",
  thread: null,
  messages: [],
  matches,
});
/** The pills outside the menu, as their words. */
const pills = (html: string) =>
  [
    ...html.matchAll(/<button[^>]*aria-pressed="(\w+)"[^>]*>(.*?)<\/button>/g),
  ].map(([, on, inner]) => [inner.replace(/<[^>]*>/g, ""), on]);

test.describe("SupportThreadDialog compose form", () => {
  test("every topic is in view, and the match on screen is already chosen", () => {
    const html = render({ isTeamWorkspace: true, state: ready(MATCHES) });
    expect(html).toContain("<h2>Message Advantage</h2>");
    expect(html).toContain("· optional");
    expect(pills(html)).toEqual([
      ["Uploading a video", "false"],
      ["Plan and billing", "false"],
      ["My team", "false"],
      ["An idea", "false"],
    ]);
    expect(html).toContain('<span class="truncate">vs. Perot</span>');
    expect(html).toMatch(
      /This match<\/h4><div data-row="vs. Raphael Perot" data-chosen="true"/,
    );
    expect(html).toMatch(
      /Recent matches<\/h4><div data-row="vs. Rafael Nadal" data-chosen="false"/,
    );
    expect(html).toContain("Oct 10 · 6-7, 0-2");
    expect(html).toContain(">Cancel<");
    expect(html).toContain(">Send<");
  });

  test("away from a match nothing is chosen; a personal workspace has no team", () => {
    const html = render({ state: ready(MATCHES.slice(1)) });
    expect(html).toContain('<span class="truncate">A match</span>');
    expect(html).not.toContain("This match");
    expect(html).not.toContain('data-chosen="true"');
    expect(html).not.toContain("My team");
  });

  test("with no matches there is no match pill", () => {
    expect(render({ state: ready([]) })).not.toContain("A match");
  });

  test("the message can be written while the matches load", () => {
    const html = render({ state: { status: "loading", hasThread: false } });
    expect(html).toContain("Loading your matches");
    expect(html).toContain("Uploading a video");
    expect(html.match(/<textarea[^>]*>/)?.[0]).not.toContain("disabled=");
    expect(html).not.toContain("Loading messages");
  });

  test("a returning conversation loads as one", () => {
    const html = render({ state: { status: "loading", hasThread: true } });
    expect(html).toContain("Loading messages");
    expect(html).not.toContain("Uploading a video");
  });
});

test.describe("SupportThreadDialog thread view", () => {
  const thread = {
    id: "t-1",
    origin: "account_menu",
    lastPlayerMessageAt: "2026-11-03T10:05:00Z",
    lastStaffMessageAt: "2026-11-03T09:12:00Z",
    playerReadAt: null,
    createdAt: "2026-10-28T12:00:00Z",
  };
  const message = (
    id: string,
    authorRole: string,
    body: string,
    createdAt: string,
    authorName: string | null = null,
  ) => ({
    id,
    authorRole,
    authorName,
    body,
    topic: null,
    matchId: null,
    createdAt,
  });
  const messages = [
    message("a", "player", "An older question.", "2026-10-28T12:00:00Z"),
    message(
      "b",
      "staff",
      "Done. The score now runs right from 4-3 in the first set.",
      "2026-11-03T09:12:00Z",
      "Cj",
    ),
    message("c", "player", "Looks right now, thanks.", "2026-11-03T10:05:00Z"),
  ];

  test("renders the seeded messages with their authors and a reply box", () => {
    const html = render({
      state: { status: "ready", thread, messages, matches: MATCHES },
    });
    expect(html).toContain(
      "Done. The score now runs right from 4-3 in the first set.",
    );
    expect(html).toContain("Looks right now, thanks.");
    expect(html).toContain("Cj at Advantage");
    expect(html).toContain(">You<");
    expect(html).toContain("Tuesday, Nov 3");
    expect(html).toContain('placeholder="Write a reply"');
    // No About picker once a thread exists.
    expect(html).not.toContain("data-menu");
  });

  test("days before yesterday fold behind 'Show N earlier'", () => {
    const html = render({
      state: { status: "ready", thread, messages, matches: [] },
    });
    expect(html).toContain("Show 1 earlier · From Wednesday, Oct 28");
    expect(html).not.toContain("An older question.");
  });
});
