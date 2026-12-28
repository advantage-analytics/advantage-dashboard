import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  NOT_IN_LINEUP,
  SCOUTED_LINEUP_FAILED,
  SCOUTED_LINEUP_REFUSED,
  saveScoutedLineup,
  scoutedLineupOptions,
  scoutedLineupSpot,
  scoutedLineupValue,
} from "@/lib/data/scouted-lineup";

import { createLoader } from "./fixtures/vm-modules";

/**
 * "Edit lineup" on the opponent profile (`/dashboard/opponents/[playerId]`):
 * the ⋯ menu in the title row, its one-field dialog, and the write behind
 * Save. Offline: the real component files through `createLoader()`, a fake
 * Supabase client, no session.
 *
 * What it pins:
 *   - WHO sees it: staff of the team that scouted the player
 *     (`canSetLineup`, `scouted_player()`'s own answer) and nobody else, and
 *     never the roster profile;
 *   - the PAYLOAD: Save calls the Server Action with the player's id and the
 *     chosen spot, and the action calls `set_scouted_lineup` as the signed-in
 *     user with exactly those two arguments;
 *   - the STATES: a refusal shows one line and keeps the dialog open; success
 *     closes it and refreshes.
 */

const PLAYER = "11111111-1111-4111-8111-111111111111";
const DIR = "src/components/dashboard/team/player-profile";
const ACTIONS = readFileSync(`${DIR}/opponent-profile-actions.tsx`, "utf8");
const DIALOG = readFileSync(`${DIR}/edit-scouted-lineup-dialog.tsx`, "utf8");
const SERVER_ACTION = readFileSync(
  "src/lib/data/scouted-lineup-actions.ts",
  "utf8",
);

/* ── The options ─────────────────────────────────────────────────────────── */

test("the select offers #1–#6 singles, then Not in lineup", () => {
  expect(scoutedLineupOptions(null).map((o) => o.label)).toEqual([
    "#1 singles",
    "#2 singles",
    "#3 singles",
    "#4 singles",
    "#5 singles",
    "#6 singles",
    "Not in lineup",
  ]);
  expect(scoutedLineupOptions(3)).toEqual(scoutedLineupOptions(null));
});

test("a stored spot outside the six stays its own row, so Save cannot change it by accident", () => {
  const options = scoutedLineupOptions(8);
  expect(options[0]).toEqual({ value: "8", label: "#8 singles" });
  expect(options).toHaveLength(8);
  expect(scoutedLineupSpot(scoutedLineupValue(8))).toBe(8);
});

test("a select value saves as a whole spot from 1, or null", () => {
  expect(scoutedLineupValue(null)).toBe(NOT_IN_LINEUP);
  expect(scoutedLineupValue(4)).toBe("4");
  expect(scoutedLineupSpot("4")).toBe(4);
  expect(scoutedLineupSpot(NOT_IN_LINEUP)).toBeNull();
  for (const junk of ["", "0", "-2", "1.5", "abc"])
    expect(scoutedLineupSpot(junk), junk).toBeNull();
});

/* ── The write ───────────────────────────────────────────────────────────── */

function fakeClient(error: { code?: string; message: string } | null = null) {
  const calls: { name: string; args: unknown }[] = [];
  const client = {
    rpc(name: string, args: unknown) {
      calls.push({ name, args });
      return Promise.resolve({ data: null, error });
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

test("saving calls set_scouted_lineup with the player and the spot, and nothing else", async () => {
  const { client, calls } = fakeClient();
  expect(
    await saveScoutedLineup(client, { playerId: PLAYER, spot: 3 }),
  ).toEqual({ ok: true });
  expect(
    await saveScoutedLineup(client, { playerId: PLAYER, spot: null }),
  ).toEqual({ ok: true });
  expect(calls).toEqual([
    { name: "set_scouted_lineup", args: { p_player_id: PLAYER, p_spot: 3 } },
    { name: "set_scouted_lineup", args: { p_player_id: PLAYER, p_spot: null } },
  ]);
});

test("a refusal and a failure are each one sentence, and neither throws", async () => {
  const refused = fakeClient({
    code: "42501",
    message: "not authorized to set this player's lineup",
  });
  expect(
    await saveScoutedLineup(refused.client, { playerId: PLAYER, spot: 1 }),
  ).toEqual({ ok: false, error: SCOUTED_LINEUP_REFUSED });

  const failed = fakeClient({ message: "connection reset" });
  expect(
    await saveScoutedLineup(failed.client, { playerId: PLAYER, spot: 1 }),
  ).toEqual({ ok: false, error: SCOUTED_LINEUP_FAILED });
  // The database's own words are not shown.
  expect(SCOUTED_LINEUP_REFUSED).not.toMatch(/authorized|42501/);
});

test("an id that is not a uuid, or a spot that is not one, never reaches the database", async () => {
  const { client, calls } = fakeClient();
  for (const input of [
    { playerId: "not-a-uuid", spot: 1 },
    { playerId: PLAYER, spot: 0 },
    { playerId: PLAYER, spot: 1.5 },
  ])
    expect(await saveScoutedLineup(client, input)).toEqual({
      ok: false,
      error: SCOUTED_LINEUP_FAILED,
    });
  expect(calls).toEqual([]);
});

test("the Server Action runs as the signed-in user: the cookie client, never the service role", () => {
  expect(SERVER_ACTION.trimStart().startsWith('"use server";')).toBe(true);
  expect(SERVER_ACTION).toContain('from "@/lib/supabase/server"');
  expect(SERVER_ACTION).toMatch(
    /const supabase = await createClient\(\);\s+const result = await saveScoutedLineup\(supabase, input\);/,
  );
  for (const source of [
    SERVER_ACTION,
    readFileSync("src/lib/data/scouted-lineup.ts", "utf8"),
  ])
    expect(source).not.toMatch(/supabase\/admin|lazyAdminClient|service_role/);
});

/* ── The ⋯ menu ──────────────────────────────────────────────────────────── */

type Props = Record<string, unknown>;
type El = React.ReactElement<Props>;

const kids = (node: React.ReactNode): El[] =>
  React.Children.toArray(node).filter(React.isValidElement) as El[];

/** Every element under `node`, depth first, through fragments and props. */
function walk(node: React.ReactNode): El[] {
  return kids(node).flatMap((el) => [el, ...walk(el.props.children as never)]);
}

interface Harness {
  /** Every `setScoutedLineup` call's argument. */
  saves: unknown[];
  /** What the action answers next; an Error is a thrown request. */
  answer: { ok: true } | { ok: false; error: string } | Error;
  refreshed: number;
  /** Fake `useState` cells, in call order. */
  state: unknown[];
  /** The viewer's role in the active team. */
  role: string;
  /** The title's button count, as last recorded for the skeleton. */
  frame?: number;
}

function load(h: Harness, react: unknown = React) {
  const Passthrough = ({ children }: { children?: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children);
  const loader = createLoader({
    stubs: {
      react,
      "next/navigation": {
        useRouter: () => ({ refresh: () => (h.refreshed += 1) }),
      },
      "@/components/dashboard/shared/chrome-tooltip": {
        ChromeTooltip: ({
          label,
          children,
        }: {
          label: string;
          children?: React.ReactNode;
        }) => React.createElement("span", { "data-tooltip": label }, children),
      },
      // The menu drawn open, so its rows are in the markup.
      "@/components/ui/float-menu": {
        FloatMenu: ({
          trigger,
          label,
          children,
        }: {
          trigger: React.ReactNode;
          label: string;
          children?: React.ReactNode;
        }) =>
          React.createElement(
            React.Fragment,
            null,
            trigger,
            React.createElement(
              "div",
              { role: "menu", "aria-label": label },
              children,
            ),
          ),
        FloatMenuItem: ({ label }: { label: string }) =>
          React.createElement("button", { role: "menuitem" }, label),
      },
      "@/components/ui/menu-select": {
        MenuSelect: ({
          label,
          value,
          options,
        }: {
          label: string;
          value: string;
          options: { value: string; label: string }[];
        }) =>
          React.createElement(
            "select",
            { "aria-label": label, value, readOnly: true },
            options.map((o) =>
              React.createElement(
                "option",
                { key: o.value, value: o.value },
                o.label,
              ),
            ),
          ),
      },
      "@/components/dashboard/settings/settings-card": {
        SettingsField: Passthrough,
      },
      "@/components/dashboard/team/dialog-shell": {
        RosterDialog: ({
          title,
          description,
          children,
          footer,
        }: {
          title: string;
          description: string;
          children?: React.ReactNode;
          footer: React.ReactNode;
        }) =>
          React.createElement(
            "div",
            { role: "dialog", "aria-label": title },
            React.createElement("p", null, description),
            children,
            React.createElement("footer", null, footer),
          ),
        DialogProblem: ({ message }: { message: string | null }) =>
          message ? React.createElement("p", { role: "alert" }, message) : null,
      },
      "@/components/dashboard/matches/match-actions/menu-row-classes": {
        MENU_ROW_ICON: "menu-row-icon",
      },
      "@/lib/ui/adv-button": {
        advButton: (variant: string) => `adv-${variant}`,
      },
      "@/lib/data/scouted-lineup-actions": {
        setScoutedLineup: async (input: unknown) => {
          h.saves.push(input);
          if (h.answer instanceof Error) throw h.answer;
          return h.answer;
        },
      },
      // The roster's ⋯ file, for its icon-button class alone: loading the
      // real one would pull in the whole Edit player dialog.
      "@/components/dashboard/team/player-profile/profile-actions": {
        ICON_BUTTON: "profile-icon-button",
      },
      "@/components/dashboard/loading/profile-shape-memory": {
        useRememberProfileFrame: (actions: number) => {
          h.frame = actions;
        },
      },
      "@/components/dashboard/team/player-profile/edit-opponent-team-dialog": {
        EditOpponentTeamDialog: () => null,
      },
      "@/components/dashboard/workspace-provider": {
        useWorkspace: () => ({
          active: { id: "prog-1", kind: "team", role: h.role },
        }),
      },
      "next/link": {
        __esModule: true,
        default: ({
          href,
          children,
          ...rest
        }: {
          href: string;
          children?: React.ReactNode;
        }) => React.createElement("a", { href, ...rest }, children),
      },
    },
  });
  return {
    ...(loader.load(`${DIR}/edit-scouted-lineup-dialog.tsx`) as {
      EditScoutedLineupDialog: (props: Props) => El;
    }),
    ...(loader.load(`${DIR}/opponent-profile-actions.tsx`) as {
      OpponentProfileActions: React.FC<Props>;
    }),
  };
}

const harness = (): Harness => ({
  saves: [],
  answer: { ok: true },
  refreshed: 0,
  state: [],
  role: "coach",
});

const PROPS = {
  playerId: PLAYER,
  playerName: "Jake Sterling",
  lineupSpot: 2,
};

/** An opponent met twice, one of the meetings recorded by the viewer. */
const TEAM = {
  program: null,
  school: "Rival College",
  unattached: false,
  matchIds: ["m1", "m2"],
  editableMatchIds: ["m1"],
};

const actions = (h: Harness, over: Props = {}) =>
  renderToStaticMarkup(
    React.createElement(load(h).OpponentProfileActions, {
      name: "Jake Sterling",
      firstName: "Jake",
      askHref: "/dashboard/team/ask?opponent=jake",
      team: null,
      scouted: null,
      ...over,
    }),
  );

const rowsOf = (html: string) =>
  [...html.matchAll(/role="menuitem">([^<]+)</g)].map((m) => m[1]);

test("staff get Ask and the roster's own ⋯, with Edit lineup for a recorded player", () => {
  const html = actions(harness(), {
    scouted: { playerId: PLAYER, lineupSpot: 2, canSetLineup: true },
  });
  expect(html).toContain('data-tooltip="Ask about Jake"');
  // The roster profile's own control: its class, its name, its tooltip.
  expect(html).toContain('data-tooltip="More"');
  expect(html).toMatch(
    /<button type="button" aria-label="More" aria-haspopup="menu" aria-expanded="false" class="profile-icon-button">/,
  );
  expect(rowsOf(html)).toEqual(["Edit lineup"]);
  // Closed until the row is chosen.
  expect(html).not.toContain('role="dialog"');
});

test("Edit team is offered exactly where a write would reach a match", () => {
  // Staff over any meeting, and beside Edit lineup when both apply.
  expect(rowsOf(actions(harness(), { team: TEAM }))).toEqual(["Edit team"]);
  expect(
    rowsOf(
      actions(harness(), {
        team: TEAM,
        scouted: { playerId: PLAYER, lineupSpot: null, canSetLineup: true },
      }),
    ),
  ).toEqual(["Edit team", "Edit lineup"]);
  // Nobody met: nothing to write on.
  const film = { ...TEAM, matchIds: [], editableMatchIds: [] };
  expect(actions(harness(), { team: film })).not.toContain('"More"');
  // A player changes a set team only when they recorded every meeting.
  const player = { ...harness(), role: "player" };
  expect(actions(player, { team: TEAM })).not.toContain('"More"');
  expect(
    rowsOf(
      actions(player, { team: { ...TEAM, editableMatchIds: ["m1", "m2"] } }),
    ),
  ).toEqual(["Edit team"]);
});

test("the page records how many buttons its title drew", () => {
  const h = harness();
  actions(h, { scouted: { canSetLineup: true } });
  expect(h.frame).toBe(2);
  actions(h, { scouted: null });
  expect(h.frame).toBe(1);
  actions(h, { askHref: null });
  expect(h.frame).toBe(0);
});

test("a viewer who may change nothing gets Ask and no ⋯", () => {
  const html = actions(
    { ...harness(), role: "player" },
    { scouted: { playerId: PLAYER, lineupSpot: 2, canSetLineup: false } },
  );
  expect(html).toContain("Ask about Jake");
  expect(html).not.toContain('aria-label="More"');
});

test("the page hands the menu scouted_player()'s own answer", () => {
  const page = readFileSync(
    "src/app/dashboard/opponents/[playerId]/page.tsx",
    "utf8",
  );
  expect(page).toContain("canSetLineup: profile.scouted.canSetLineup");
  expect(page).toMatch(/if \(!profile\) notFound\(\);/);
});

test("it is the roster profile's button and menu, and it is not on the roster profile", () => {
  expect(ACTIONS).toContain('import { ICON_BUTTON } from "./profile-actions";');
  for (const part of ["ChromeTooltip", "FloatMenu", "FloatMenuItem"])
    expect(ACTIONS, part).toContain(`<${part}`);

  const rosterPage = readFileSync(
    "src/app/dashboard/team/roster/[playerId]/page.tsx",
    "utf8",
  );
  const rosterActions = readFileSync(`${DIR}/profile-actions.tsx`, "utf8");
  for (const source of [rosterPage, rosterActions]) {
    expect(source).not.toMatch(
      /OpponentProfileActions|opponent-profile-actions/,
    );
    expect(source).not.toContain("Edit lineup");
    expect(source).not.toMatch(/set_scouted_lineup|setScoutedLineup/);
  }
});

/* ── The dialog ──────────────────────────────────────────────────────────── */

test("the dialog is one select and Cancel / Save, opened on the stored spot", () => {
  const { EditScoutedLineupDialog } = load(harness());
  const html = renderToStaticMarkup(
    React.createElement(EditScoutedLineupDialog as unknown as React.FC<Props>, {
      ...PROPS,
      onClose() {},
    }),
  );
  expect(html).toContain('role="dialog" aria-label="Edit lineup"');
  expect(html).toContain(
    "Where Jake Sterling plays in their team&#x27;s singles lineup, as you last saw it.",
  );
  expect(html.match(/<select/g)).toHaveLength(1);
  expect(html).toContain('<select aria-label="Lineup spot"');
  expect(html).toContain('<option value="2" selected="">#2 singles</option>');
  expect(html).toContain('<option value="none">Not in lineup</option>');
  expect(html.match(/<option/g)).toHaveLength(7);
  // Cancel, then one primary.
  expect(
    [
      ...html.matchAll(
        /<button type="button" class="(adv-\w+)"[^>]*>([^<]+)</g,
      ),
    ].map((m) => [m[1], m[2]]),
  ).toEqual([
    ["adv-outline", "Cancel"],
    ["adv-primary", "Save"],
  ]);
  expect(html).not.toContain('role="alert"');
});

/**
 * The dialog called as a plain function over fake hooks, so Save's handler
 * can be pressed: `useState` cells live in `h.state`, and `useTransition`
 * runs the save at once and hands the promise back to await.
 */
function drive(h: Harness, props: Props) {
  let pending: Promise<void> = Promise.resolve();
  const setters: ((value: unknown) => void)[] = [];
  let cell = 0;
  const react = {
    ...React,
    useState: (initial: unknown) => {
      const index = cell++;
      if (!(index in h.state))
        h.state[index] =
          typeof initial === "function"
            ? (initial as () => unknown)()
            : initial;
      setters[index] ??= (value) => (h.state[index] = value);
      return [h.state[index], setters[index]];
    },
    useTransition: () => [
      false,
      (run: () => Promise<void>) => {
        pending = run();
      },
    ],
  };
  const { EditScoutedLineupDialog } = load(h, react);
  const render = () => {
    cell = 0;
    return EditScoutedLineupDialog(props);
  };
  const footer = (el: El) => walk(el.props.footer as never);
  return {
    render,
    /** The select's current value and its change handler. */
    select: (el: El) =>
      walk(el.props.children as never).find((e) => "options" in e.props)!
        .props as { value: string; onChange: (v: string) => void },
    problem: (el: El) =>
      walk(el.props.children as never).find((e) => "message" in e.props)!.props
        .message as string | null,
    async press(el: El, label: "Save" | "Cancel") {
      const button = footer(el).find((e) =>
        React.Children.toArray(e.props.children as never).includes(label),
      )!;
      (button.props.onClick as () => void)();
      await pending;
    },
  };
}

test("Save sends the player's id and the chosen spot, then closes and refreshes", async () => {
  const h = harness();
  let closed = 0;
  const d = drive(h, { ...PROPS, onClose: () => (closed += 1) });

  let el = d.render();
  expect(d.select(el).value).toBe("2");
  d.select(el).onChange("5");
  el = d.render();
  expect(d.select(el).value).toBe("5");
  await d.press(el, "Save");

  expect(h.saves).toEqual([{ playerId: PLAYER, spot: 5 }]);
  expect(closed).toBe(1);
  expect(h.refreshed).toBe(1);
});

test("Not in lineup saves a null spot", async () => {
  const h = harness();
  const d = drive(h, { ...PROPS, onClose() {} });
  d.select(d.render()).onChange(NOT_IN_LINEUP);
  await d.press(d.render(), "Save");
  expect(h.saves).toEqual([{ playerId: PLAYER, spot: null }]);
});

test("a refusal shows its one line and keeps the dialog open, on the value that was refused", async () => {
  const h = harness();
  h.answer = { ok: false, error: SCOUTED_LINEUP_REFUSED };
  let closed = 0;
  const d = drive(h, { ...PROPS, onClose: () => (closed += 1) });
  d.select(d.render()).onChange("1");
  await d.press(d.render(), "Save");

  const el = d.render();
  expect(d.problem(el)).toBe(SCOUTED_LINEUP_REFUSED);
  expect(d.select(el).value).toBe("1");
  expect(closed).toBe(0);
  expect(h.refreshed).toBe(0);

  // Trying again clears the line first, and a save that lands closes it.
  h.answer = { ok: true };
  await d.press(el, "Save");
  expect(d.problem(d.render())).toBeNull();
  expect(closed).toBe(1);
  expect(h.refreshed).toBe(1);
});

test("a request that never came back says so and stays open", async () => {
  const h = harness();
  h.answer = new Error("fetch failed");
  let closed = 0;
  const d = drive(h, { ...PROPS, onClose: () => (closed += 1) });
  await d.press(d.render(), "Save");
  expect(d.problem(d.render())).toBe(SCOUTED_LINEUP_FAILED);
  expect(closed).toBe(0);
});

test("Cancel closes without saving", async () => {
  const h = harness();
  let closed = 0;
  const d = drive(h, { ...PROPS, onClose: () => (closed += 1) });
  d.select(d.render()).onChange("6");
  await d.press(d.render(), "Cancel");
  expect(h.saves).toEqual([]);
  expect(closed).toBe(1);
  expect(h.refreshed).toBe(0);
});

test("while a save is in flight the spinner rides in Save and nothing else can be pressed", () => {
  // `busy` is `useTransition`'s flag: it disables the select and both
  // buttons, and holds the X and Esc (`onOpenChange` ignores a close).
  expect(DIALOG).toMatch(/const \[busy, start\] = useTransition\(\);/);
  expect(DIALOG.match(/disabled=\{busy\}/g)).toHaveLength(3);
  expect(DIALOG).toMatch(/if \(!open && !busy\) onClose\(\);/);
  expect(DIALOG).toMatch(
    /\{busy && <Loader2 className="size-3\.5 animate-spin" aria-hidden \/>\}\s*Save/,
  );
});
