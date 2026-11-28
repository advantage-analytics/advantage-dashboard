import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  courtEndAnswerOutdated,
  courtEndAnsweredFor,
} from "@/components/dashboard/matches/new-match-wizard/scouting-seats";
import {
  courtEndHint,
  courtEndQuestion,
  scoutingNamePlaceholders,
  scoutingSeatLabels,
} from "@/components/dashboard/matches/new-match-wizard/court-end-question";
import {
  DEFAULT_FORM_DATA,
  type FormData,
  type OpponentTeamProgram,
} from "@/components/dashboard/matches/new-match-wizard/types";
import { collectMatchCompletionRequirements } from "@/components/dashboard/matches/new-match-wizard/validation";
import { uploadWizardHarness } from "./fixtures/upload-wizard-hook";
import { createLoader } from "./fixtures/vm-modules";

/**
 * T16 (plan step D3) — a scouting match on the wizard's last two steps.
 *
 * A scouting match is film of two players who are both somebody else's, so
 * nothing on these steps may say "You", read a roster player back, or offer
 * to save a hand and backhand to the uploader's own profile. What it draws
 * instead (frames 1c / 1c′):
 *
 *   - the details step's Players section as two TYPED rows, each with the
 *     directory school search, the school on the line under the name;
 *   - the grey scouting note, on that step and for no other subject;
 *   - the court-end question naming both typed players at each end.
 *
 * The court-end answer is `initialTopPlayerIsPlayer1` — one of the three
 * inputs that attribute every statistic to the wrong player when wrong
 * (`docs/ui-revamp-guardrails.md` §4). Its meaning is pinned here: `true` is
 * seat one (`player1_name`) at the top of the first frame, whatever the
 * wording.
 *
 * Offline. The steps are the real components, rendered to static markup
 * through the VM loader; only what a static render cannot reach (the wizard's
 * own wiring) is read from source.
 */

const WIZARD = "src/components/dashboard/matches/new-match-wizard";
const source = (path: string) => readFileSync(resolve(path), "utf8");

const loader = createLoader({
  stubs: {
    // The team field reads the workspace's squad and searches the directory;
    // neither is reachable offline, and a static render never searches.
    "@/components/dashboard/workspace-provider": {
      useWorkspace: () => ({ active: { kind: "team", team: null } }),
    },
    "@/components/dashboard/schedule/static/use-program-search": {
      useProgramSearch: () => [],
    },
    // Server actions and a worker the details step imports but a static
    // render never calls (they run in effects and handlers).
    "@/lib/video/trim": {},
    "@/lib/schedule/actions": {
      saveOpponentPlayer: async () => ({ saved: false }),
    },
    "@/lib/wizard/actions": new Proxy({}, { get: () => async () => [] }),
    "@/components/dashboard/matches/match-actions/attach-line-picker": {
      AttachLinePicker: () => null,
    },
    "@/hooks/use-video-filmstrip": {
      useVideoFilmstrip: () => ({ frames: [], isLoading: false }),
    },
  },
});

type Props = Record<string, unknown>;
const { DetailsStepContent } = loader.load(
  `${WIZARD}/DetailsStepContent.tsx`,
) as { DetailsStepContent: React.ComponentType<Props> };
const { TrimStepContent } = loader.load(`${WIZARD}/TrimStepContent.tsx`) as {
  TrimStepContent: React.ComponentType<Props>;
};
const { ImportIdentityNotice } = loader.load(
  `${WIZARD}/ImportIdentityNotice.tsx`,
) as { ImportIdentityNotice: React.ComponentType<Props> };
const { OpponentTeamField } = loader.load(
  "src/components/dashboard/matches/opponent-team-field.tsx",
) as { OpponentTeamField: React.ComponentType<Props> };

const program = (id: string, schoolName: string): OpponentTeamProgram => ({
  id,
  schoolName,
  shortCode: null,
  crestUrl: null,
  conference: null,
  division: null,
});

const form = (over: Partial<FormData> = {}): FormData => ({
  ...DEFAULT_FORM_DATA,
  date: "2026-11-23",
  ...over,
});

const NOTE =
  "Only ZZ Test Program’s staff can see this match. It shows on Opponents under both players and stays out of your roster, team statistics and records.";

/** The details step, for a scouting subject unless `props` says otherwise. */
function details(formData: FormData, props: Props = {}): string {
  return renderToStaticMarkup(
    React.createElement(DetailsStepContent, {
      formData,
      onInputChange: () => {},
      onFormatChange: () => {},
      onScoreChange: () => {},
      onTiebreakChange: () => {},
      isProcessingProvider: true,
      workspaceKind: "team",
      // What `MatchStep` hands a scouting match: seat one's typed name (blank
      // until it is typed), nobody's roster row, and never "self".
      subject: {
        name: formData.playerName,
        isSelf: false,
        playerId: null,
        userId: "viewer",
        rosterStyle: null,
        canSaveStyle: false,
      },
      preset: null,
      attachedLine: null,
      onAttach: () => {},
      onDetach: () => {},
      exportRead: false,
      error: null,
      scoreCheckVisible: false,
      onScoreCheckDismiss: () => {},
      oneSetSettled: false,
      onOneSet: () => {},
      onUndoOneSet: () => {},
      scouting: { programName: "ZZ Test Program" },
      ...props,
    }),
  );
}

/** One seat's row, cut out of the step's markup. */
function seatRow(html: string, seat: 1 | 2): string {
  const start = html.indexOf(`data-scouting-seat="${seat}"`);
  expect(start, `seat ${seat}`).toBeGreaterThanOrEqual(0);
  const next =
    seat === 1
      ? html.indexOf('data-scouting-seat="2"')
      : html.indexOf('data-testid="scouting-note"');
  return html.slice(start, next);
}

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

const NAMED = form({
  playerName: "Jake Sterling",
  opponentName: "Alejandro Lopes",
  playerTeamProgram: program("prog-osu", "Ohio State University"),
  playerTeamSource: "picked",
  opponentTeamSchool: "Riverside Academy",
  opponentTeamSource: "typed",
});

// ─── Criterion 1: two typed players, each with the school search ───────────

test.describe("the details step for a scouting subject", () => {
  test("opens as two typed name fields, each offering the directory school search", () => {
    const html = details(form());
    for (const seat of [1, 2] as const) {
      const row = seatRow(html, seat);
      // A typed field, not a roster read-back and not the opponent menu.
      expect(row).toContain(`aria-label="Player ${seat} name"`);
      expect(row).toMatch(/<input[^>]*aria-label="Player \d name"/);
      // The existing "their team" field, in its link state.
      expect(row).toContain("Add their team");
      // No school yet: the crest slot is the dashed empty square.
      expect(row).toContain('data-crest-slot="empty"');
      // Hand and backhand are the same required selects, named by seat.
      expect(row).toContain(`aria-label="Player ${seat} hand"`);
      expect(row).toContain(`aria-label="Player ${seat} backhand"`);
    }
    // Neither row is the played match's: no opponent field, no step-1 pick.
    expect(html).not.toContain('aria-label="Opponent"');
    expect(html).not.toContain("Picked on step 1");
  });

  test("both rows bind the one directory field: seat one to playerTeam*, seat two to opponentTeam*", () => {
    const src = source(`${WIZARD}/ScoutingPlayers.tsx`);
    // One field component, mounted once in the row both seats share.
    expect(src).toContain(
      'import { OpponentTeamField } from "@/components/dashboard/matches/opponent-team-field";',
    );
    expect(src.match(/<OpponentTeamField/g)?.length).toBe(1);
    expect(src.match(/<SeatRow/g)?.length).toBe(2);
    const [, seatOne, seatTwo] = src.split("<SeatRow");
    for (const key of [
      "playerTeamProgram",
      "playerTeamSchool",
      "playerTeamSource",
    ]) {
      expect(seatOne, key).toContain(`formData.${key}`);
      expect(seatOne, key).toContain(`onInputChange("${key}"`);
      expect(seatTwo, key).not.toContain(key);
    }
    for (const key of [
      "opponentTeamProgram",
      "opponentTeamSchool",
      "opponentTeamSource",
    ]) {
      expect(seatTwo, key).toContain(`formData.${key}`);
      expect(seatTwo, key).toContain(`onInputChange("${key}"`);
      expect(seatOne, key).not.toContain(key);
    }
    // The names are the two seats the row writer saves.
    expect(seatOne).toContain('onInputChange("playerName", name)');
    expect(seatTwo).toContain('onInputChange("opponentName", name)');
  });

  test("a named seat reads back with its school on the line under the name, the crest to the left", () => {
    const html = details(NAMED);
    const one = seatRow(html, 1);
    const two = seatRow(html, 2);

    for (const [row, name, school, seat] of [
      [one, "Jake Sterling", "Ohio State University", 1],
      [two, "Alejandro Lopes", "Riverside Academy", 2],
    ] as const) {
      // Read back, with the pencil's accessible name — no longer a field.
      expect(row).not.toContain(`aria-label="Player ${seat} name"`);
      expect(row).toContain(`aria-label="Change player ${seat}, ${name}"`);
      // Crest, then the name, then the school, then the two answers.
      const crest = row.indexOf("size-[20px]");
      const at = row.indexOf(`>${name}<`);
      const under = row.indexOf(`>${school}<`);
      const hand = row.indexOf(`aria-label="Player ${seat} hand"`);
      expect(crest).toBeGreaterThanOrEqual(0);
      expect(at).toBeGreaterThan(crest);
      expect(under).toBeGreaterThan(at);
      expect(hand).toBeGreaterThan(under);
      // A school is set: no empty slot, and the school is changed by its own
      // pencil — the field's under-name layout draws no second crest.
      expect(row).not.toContain('data-crest-slot="empty"');
      expect(row).toContain(`aria-label="Change their team, ${school}"`);
      expect(row.match(/size-\[20px\]/g)?.length).toBe(1);
      expect(row).not.toContain("size-[26px]");
    }
  });

  test("the team field's under-name layout is the school and a pencil; its default is untouched", () => {
    const base = {
      program: program("prog-osu", "Ohio State University"),
      school: null,
      source: "picked",
      onChange: () => {},
    };
    const under = renderToStaticMarkup(
      React.createElement(OpponentTeamField, { ...base, layout: "under-name" }),
    );
    expect(under).toContain("lucide-pencil");
    expect(under).not.toContain("size-[26px]");
    expect(under).not.toContain(">Change<");

    // Everywhere else — the played match's opponent row, the edit dialog —
    // it is still crest + school + "Change".
    const line = renderToStaticMarkup(
      React.createElement(OpponentTeamField, base),
    );
    expect(line).toContain("size-[26px]");
    expect(line).toContain(">Change<");
    expect(line).not.toContain("lucide-pencil");
  });

  test("nothing says You, and nothing offers to save a scouted style to the uploader's profile", () => {
    for (const html of [details(form()), details(NAMED)]) {
      expect(text(html)).not.toMatch(/\bYou\b/);
      expect(html).not.toContain("Save to your profile");
      expect(html).not.toContain("Use for ");
      expect(html).not.toContain("from your profile");
    }
    // The score rows name the seats, never "You", before the names exist.
    const blank = text(details(form()));
    expect(blank).toContain("Player 1");
    expect(blank).toContain("Player 2");
  });

  test("the wizard hands a scouting match a blank seat-one name and never 'self'", () => {
    const steps = source(`${WIZARD}/UploadWizardSteps.tsx`);
    expect(steps).toMatch(
      /name: scouting\s*\?\s*formData\.playerName\s*:\s*formData\.playerName \|\| whoPlayed\.uploaderName \|\| "You"/,
    );
    expect(steps).toMatch(
      /isSelf:\s*!preset &&\s*whoPlayed\.subject\?\.kind !== "roster" &&\s*!scouting &&\s*!adminOwner/,
    );
    // And the step looks no style up for a seat that is not on our roster.
    const step = source(`${WIZARD}/DetailsStepContent.tsx`);
    expect(step).toContain(
      "if (styleAsked.current || subject.isSelf || isScouting) return;",
    );
  });
});

// ─── Criterion 2: the grey scouting note ───────────────────────────────────

test.describe("the scouting note", () => {
  test("renders on the details step for a scouting subject, in the approved words", () => {
    const html = details(NAMED);
    const note = html.slice(html.indexOf('data-testid="scouting-note"'));
    expect(note).toContain("lucide-binoculars");
    expect(note).toContain('<b class="font-medium">Scouting.</b>');
    expect(text(note)).toContain(`Scouting. ${NOTE}`);
    // The grey note strip, not a warning.
    expect(html).toMatch(
      /class="[^"]*bg-\[var\(--surface-subtle\)\][^"]*" data-testid="scouting-note"/,
    );
  });

  test("does not render for a roster player's match, nor for the uploader's own", () => {
    const roster = details(
      form({ playerName: "Marcus Hale", opponentName: "Pat Rival" }),
      {
        scouting: null,
        subject: {
          name: "Marcus Hale",
          isSelf: false,
          playerId: "pp-marcus",
          userId: "viewer",
          rosterStyle: { hand: null, backhand: null },
          canSaveStyle: true,
        },
      },
    );
    const own = details(form({ playerName: "Sam Reid" }), {
      scouting: undefined,
      workspaceKind: "personal",
      subject: {
        name: "Sam Reid",
        isSelf: true,
        playerId: null,
        userId: "viewer",
        rosterStyle: null,
        canSaveStyle: false,
      },
    });
    for (const html of [roster, own]) {
      expect(html).not.toContain("scouting-note");
      expect(html).not.toContain("scouting-players");
      expect(html).not.toContain("stays out of your roster");
      expect(html).not.toContain("data-scouting-seat");
      // The played match's own rows are still what is drawn.
      expect(html).toContain(
        "who played, and which way — the opponent is named here and nowhere else",
      );
      expect(html).toContain('aria-label="Player hand"');
      expect(html).toContain('aria-label="Opponent hand"');
    }
    expect(roster).toContain("Picked on step 1");
    expect(roster).toContain(">Marcus Hale<");
    // The uploader's own match still says You.
    expect(own).toContain(">You<");
  });

  test("the note's words live in one place, and only a scouting subject turns the mode on", () => {
    const needle = "stays out of your roster";
    expect(source(`${WIZARD}/ScoutingPlayers.tsx`)).toContain(needle);
    expect(source(`${WIZARD}/DetailsStepContent.tsx`)).not.toContain(needle);

    const steps = source(`${WIZARD}/UploadWizardSteps.tsx`);
    expect(steps).toContain(
      'const scouting = whoPlayed.subject?.kind === "scouting";',
    );
    expect(steps).toMatch(
      /scouting \? \{ programName: scoutingProgramName \} : null/,
    );
    expect(steps).toContain("scouting={scoutingDetails}");
  });
});

// ─── Criterion 3: the court-end question ───────────────────────────────────

const SEATS = { playerOne: "Jake Sterling", playerTwo: "Alejandro Lopes" };

/** The trim step with a file in hand, as static markup. */
function trim(props: Props = {}): string {
  return renderToStaticMarkup(
    React.createElement(TrimStepContent, {
      videoFile: { name: "film.mp4" },
      probe: { width: 1920, height: 1080, durationSeconds: 600, fps: 30 },
      startSeconds: 30,
      endSeconds: 570,
      minTrimSeconds: 0,
      subjectFirstName: null,
      fixedCamera: undefined,
      initialTopPlayerIsPlayer1: undefined,
      onTrimChange: () => {},
      onAnswer: () => {},
      ...props,
    }),
  );
}

/** The court-end radiogroup's own markup. */
function courtEnd(html: string): string {
  const groups = html.split('role="radiogroup"');
  expect(groups.length).toBe(3);
  return groups[2];
}

test.describe("the court-end question for a scouting subject", () => {
  test("true is always seat one at the top of the frame — the meaning never moves", () => {
    const scouting = courtEndQuestion({
      subjectFirstName: null,
      scouting: SEATS,
    });
    expect(scouting.options).toEqual([
      { value: true, label: "Jake top, Alejandro bottom" },
      { value: false, label: "Alejandro top, Jake bottom" },
    ]);
    expect(scouting.subject).toBeUndefined();
    expect(scouting.label).toBe("Ends at the start");

    // Every other match asks exactly what it asked before.
    for (const [first, who] of [
      [null, "You"],
      ["Marcus", "Marcus"],
    ] as const) {
      expect(courtEndQuestion({ subjectFirstName: first })).toEqual({
        subject: who,
        label: "at the start",
        options: [
          { value: true, label: "Top of frame" },
          { value: false, label: "Bottom of frame" },
        ],
      });
    }
  });

  test("the trim step labels both ends with the typed names and never renders You", () => {
    const html = trim({ scoutingSeats: SEATS });
    const group = courtEnd(html);
    const top = group.indexOf("Jake top, Alejandro bottom");
    const bottom = group.indexOf("Alejandro top, Jake bottom");
    expect(top).toBeGreaterThanOrEqual(0);
    expect(bottom).toBeGreaterThan(top);
    expect(html).toContain('aria-label="Ends at the start"');
    expect(text(html)).not.toMatch(/\bYou\b/);
    expect(html).not.toContain("Top of frame<");
    // The first card is the `true` answer: chosen when player 1 is at the top.
    const chosenTop = courtEnd(
      trim({ scoutingSeats: SEATS, initialTopPlayerIsPlayer1: true }),
    );
    expect(chosenTop).toMatch(
      /aria-checked="true"[^>]*>(?:(?!<\/button>)[\s\S])*Jake top, Alejandro bottom/,
    );
    const chosenBottom = courtEnd(
      trim({ scoutingSeats: SEATS, initialTopPlayerIsPlayer1: false }),
    );
    expect(chosenBottom).toMatch(
      /aria-checked="true"[^>]*>(?:(?!<\/button>)[\s\S])*Alejandro top, Jake bottom/,
    );
    // Still about the first frame of the window, camera-relative.
    expect(html).toContain(
      "At the start of your selected window — ends change every odd game",
    );
  });

  test("every other subject's trim step is unchanged", () => {
    const own = trim();
    expect(own).toContain('aria-label="You at the start"');
    expect(courtEnd(own)).toContain("Top of frame");
    expect(courtEnd(own)).toContain("Bottom of frame");
    expect(own).not.toContain("Player 1");
    const roster = trim({ subjectFirstName: "Marcus", scoutingSeats: null });
    expect(roster).toContain('aria-label="Marcus at the start"');
    expect(roster).not.toContain("Ends at the start");
  });

  test("before the names exist the ends are the seats, and each name field says which end it is", () => {
    const blank = { playerOne: "", playerTwo: "  " };
    expect(scoutingSeatLabels(blank)).toEqual(["Player 1", "Player 2"]);
    const html = trim({ scoutingSeats: blank });
    expect(courtEnd(html)).toContain("Player 1 top, Player 2 bottom");
    expect(courtEnd(html)).toContain("Player 2 top, Player 1 bottom");
    expect(text(html)).not.toMatch(/\bYou\b/);
    // The hint says which typed field Player 1 will be — and stops saying it
    // once both seats are named.
    expect(html).toContain(
      "Player 1 is the first player you name on the next step.",
    );
    expect(courtEndHint("Answer again", SEATS)).toBe("Answer again");
    expect(courtEndHint("Answer again", null)).toBe("Answer again");
    expect(courtEndHint("Cut it first.", blank)).toBe(
      "Cut it first. Player 1 is the first player you name on the next step.",
    );

    // On the details step, the empty fields read the answer back.
    expect(scoutingNamePlaceholders(true)).toEqual([
      "Player 1, top of frame",
      "Player 2, bottom of frame",
    ]);
    expect(scoutingNamePlaceholders(false)).toEqual([
      "Player 1, bottom of frame",
      "Player 2, top of frame",
    ]);
    expect(scoutingNamePlaceholders(undefined)).toEqual([
      "Player 1",
      "Player 2",
    ]);
    const top = details(form({ initialTopPlayerIsPlayer1: true }));
    expect(seatRow(top, 1)).toContain('placeholder="Player 1, top of frame"');
    expect(seatRow(top, 2)).toContain(
      'placeholder="Player 2, bottom of frame"',
    );
    const bottom = details(form({ initialTopPlayerIsPlayer1: false }));
    expect(seatRow(bottom, 1)).toContain(
      'placeholder="Player 1, bottom of frame"',
    );
    expect(seatRow(bottom, 2)).toContain(
      'placeholder="Player 2, top of frame"',
    );
  });

  test("two players with one first name are told apart by their full names", () => {
    expect(
      scoutingSeatLabels({
        playerOne: "Jake Sterling",
        playerTwo: "jake Ross",
      }),
    ).toEqual(["Jake Sterling", "jake Ross"]);
    expect(
      scoutingSeatLabels({ playerOne: "Jake Sterling", playerTwo: "" }),
    ).toEqual(["Jake", "Player 2"]);
  });

  test("the wizard passes the two typed seats for a scouting subject only", () => {
    const steps = source(`${WIZARD}/UploadWizardSteps.tsx`);
    expect(steps).toMatch(
      /scouting\s*\?\s*\{\s*playerOne: formData\.playerName,\s*playerTwo: formData\.opponentName,\s*\}\s*:\s*null/,
    );
    expect(steps).toContain("scoutingSeats={scoutingSeats}");
    // The step words the question through the one rule, and answers it into
    // the same field, as booleans.
    const step = source(`${WIZARD}/TrimStepContent.tsx`);
    expect(step).toContain("options={courtEnd.options}");
    expect(step).toContain(
      'onChange={(v) => onAnswer("initialTopPlayerIsPlayer1", v)}',
    );
    expect(step).not.toContain('?? "You"');
  });
});

// ─── The gate and the import question, for a scouting subject ──────────────

test.describe("what a scouting match is asked for", () => {
  const blank = {
    isProcessingProvider: true,
    hasAnySetScore: true,
    playerSubjectIsRoster: false,
    opponentName: "",
    date: "2026-11-23",
    playerName: "",
    adScoring: true,
    fixedCamera: true,
    initialTopPlayerIsPlayer1: true,
  };

  test("missing answers are named by seat, never 'your name' or 'opponent'", () => {
    const { labels } = collectMatchCompletionRequirements({
      ...blank,
      scouting: true,
    });
    expect(labels).toEqual([
      "player 1 name",
      "player 2 name",
      "player 1 hand",
      "player 1 backhand",
      "player 2 hand",
      "player 2 backhand",
    ]);
    // An import asks for seat one's name too: it is a field on the step.
    expect(
      collectMatchCompletionRequirements({
        ...blank,
        scouting: true,
        isProcessingProvider: false,
      }).labels,
    ).toContain("player 1 name");

    // Every other subject is asked exactly as before.
    expect(collectMatchCompletionRequirements(blank).labels).toEqual([
      "opponent",
      "player hand",
      "player backhand",
      "opponent hand",
      "opponent backhand",
      "your name",
    ]);
  });

  test("each missing seat answer is marked on its own field, and the pill can jump to it", () => {
    const html = details(form(), {
      flaggedMissing: "player 1 name|player 2 name|player 2 hand",
    });
    expect(seatRow(html, 1)).toContain("Name this player to continue");
    expect(seatRow(html, 2)).toContain("Name this player to continue");
    expect(seatRow(html, 2)).toContain("Pick a hand to continue");
    expect(seatRow(html, 1)).not.toContain("Pick a hand to continue");

    const pill = source(`${WIZARD}/MissingFieldsPill.tsx`);
    for (const label of [
      "Player 1 name",
      "Player 2 name",
      "Player 1 hand",
      "Player 1 backhand",
      "Player 2 hand",
      "Player 2 backhand",
    ]) {
      expect(pill).toContain(`"${label.toLowerCase()}": (root) =>`);
      expect(pill).toContain(`[aria-label="${label}"]`);
    }
    // Both gates hand the collector the same fact.
    expect(source(`${WIZARD}/useWizardGates.ts`)).toContain(
      'scouting: whoPlayed.subject?.kind === "scouting",',
    );
    expect(source(`${WIZARD}/useUploadMatchWizard.ts`)).toContain(
      'scouting: matchSubject?.kind === "scouting",',
    );
  });

  test("an export is confirmed by the names it carries, not against an athlete nobody chose", () => {
    const notice = (props: Props) =>
      renderToStaticMarkup(
        React.createElement(ImportIdentityNotice, {
          comparison: { importedName: "Avery Stone", athleteName: "" },
          workspaceKind: "team",
          confirmed: false,
          rejected: false,
          onConfirm: () => {},
          onReject: () => {},
          onChangeAnswer: () => {},
          onChangeFile: () => {},
          onChangePlayer: () => {},
          scouting: { opponentName: "Blake Rivers" },
          ...props,
        }),
      );

    const asking = text(notice({}));
    expect(asking).toContain(
      "This export lists Avery Stone as player 1 and Blake Rivers as the opponent.",
    );
    expect(asking).toContain("Yes, Avery Stone is player 1");
    // Not the dead end a blank athlete name used to be.
    expect(asking).not.toContain("No player is selected yet");
    expect(asking).not.toContain("Change player");
    expect(asking).not.toMatch(/Is\s+player 1\?/);

    expect(text(notice({ confirmed: true }))).toContain(
      "Avery Stone is player 1 in this export.",
    );
    expect(text(notice({ rejected: true }))).not.toContain("Change player");

    // Without the flag the notice is what it was.
    expect(text(notice({ scouting: null }))).toContain(
      "No player is selected yet.",
    );
  });
});

// ─── The answer belongs to the seats it was given for ──────────────────────

/**
 * `initialTopPlayerIsPlayer1` is about seat one, and seat one is whoever is
 * typed there. Answered as "Jake top, Alejandro bottom", it must not survive
 * the two names being retyped or swapped — the stored boolean would then say
 * Alejandro is on top, with nothing on screen looking wrong. Driven through
 * the real hook (`uploadWizardHarness`, a VM — no DOM, no database).
 */
test.describe("a scouting court-end answer and the names it was given for", () => {
  async function scoutingWizard() {
    const h = uploadWizardHarness({ team: true });
    await h.flush();
    h.current.whoPlayed.choose({ kind: "scouting" });
    h.render();
    expect(h.current.whoPlayed.subject).toEqual({ kind: "scouting" });
    return h;
  }

  test("answered with both names showing, a rename or a swap clears it", async () => {
    for (const rename of [
      // Seat one retyped as somebody else.
      [["playerName", "Alejandro Lopes"]],
      // Seat two retyped.
      [["opponentName", "Blake Rivers"]],
      // The swap: either edit alone already makes the answer about the
      // wrong person, so the first one clears it.
      [
        ["playerName", "Alejandro Lopes"],
        ["opponentName", "Jake Sterling"],
      ],
      // A name removed is a seat nobody is in.
      [["playerName", ""]],
    ] as const) {
      const h = await scoutingWizard();
      h.current.handleInputChange("playerName", "Jake Sterling");
      h.current.handleInputChange("opponentName", "Alejandro Lopes");
      h.render();
      h.current.handleInputChange("initialTopPlayerIsPlayer1", true);
      h.render();
      expect(h.current.formData.initialTopPlayerIsPlayer1).toBe(true);

      for (const [field, value] of rename)
        h.current.handleInputChange(field, value);
      h.render();
      expect(
        h.current.formData.initialTopPlayerIsPlayer1,
        JSON.stringify(rename),
      ).toBeUndefined();
      // The names themselves are what was typed.
      const last = rename[rename.length - 1];
      expect(h.current.formData[last[0]]).toBe(last[1]);
    }
  });

  test("the same name re-settled — trimmed, re-cased, re-spaced — keeps it", async () => {
    const h = await scoutingWizard();
    h.current.handleInputChange("playerName", "Jake Sterling");
    h.current.handleInputChange("opponentName", "Alejandro Lopes");
    h.render();
    h.current.handleInputChange("initialTopPlayerIsPlayer1", false);
    h.render();
    h.current.handleInputChange("playerName", "  jake  sterling ");
    h.current.handleInputChange("opponentName", "Alejandro Lopes");
    h.render();
    expect(h.current.formData.initialTopPlayerIsPlayer1).toBe(false);
  });

  test("answered before the names exist, typing them keeps it — the ordinary first pass", async () => {
    const h = await scoutingWizard();
    h.current.handleInputChange("initialTopPlayerIsPlayer1", true);
    h.render();
    // Write-through, a keystroke at a time, then the second seat.
    for (const typed of ["J", "Ja", "Jake", "Jake Sterling"])
      h.current.handleInputChange("playerName", typed);
    h.render();
    h.current.handleInputChange("opponentName", "Alejandro Lopes");
    h.render();
    expect(h.current.formData.initialTopPlayerIsPlayer1).toBe(true);
    expect(h.current.formData.playerName).toBe("Jake Sterling");

    // One seat named when it was answered: that seat is held, the other free.
    const one = await scoutingWizard();
    one.current.handleInputChange("playerName", "Jake Sterling");
    one.render();
    one.current.handleInputChange("initialTopPlayerIsPlayer1", true);
    one.render();
    one.current.handleInputChange("opponentName", "Alejandro Lopes");
    one.render();
    expect(one.current.formData.initialTopPlayerIsPlayer1).toBe(true);
    one.current.handleInputChange("playerName", "Jake Ross");
    one.render();
    expect(one.current.formData.initialTopPlayerIsPlayer1).toBeUndefined();
  });

  test("answering again re-anchors it to the names on screen now", async () => {
    const h = await scoutingWizard();
    h.current.handleInputChange("playerName", "Jake Sterling");
    h.current.handleInputChange("opponentName", "Alejandro Lopes");
    h.render();
    h.current.handleInputChange("initialTopPlayerIsPlayer1", true);
    h.render();
    h.current.handleInputChange("playerName", "Alejandro Lopes");
    h.current.handleInputChange("opponentName", "Jake Sterling");
    h.render();
    expect(h.current.formData.initialTopPlayerIsPlayer1).toBeUndefined();
    h.current.handleInputChange("initialTopPlayerIsPlayer1", false);
    h.render();
    // Other answers on the step never touch it.
    h.current.handleInputChange("playerHand", "left");
    h.current.handleInputChange("opponentTeamSchool", "Riverside Academy");
    h.render();
    expect(h.current.formData.initialTopPlayerIsPlayer1).toBe(false);
  });

  test("the rule itself: a seat named at answer time must still hold that name", () => {
    const shown = courtEndAnsweredFor({
      playerOne: "Jake Sterling",
      playerTwo: "",
    });
    expect(shown).toEqual(["jake sterling", ""]);
    const now = (playerOne: string, playerTwo: string) =>
      courtEndAnswerOutdated(shown, { playerOne, playerTwo });
    expect(now("Jake Sterling", "Anyone At All")).toBe(false);
    expect(now("Jake Ross", "")).toBe(true);
    expect(now("", "")).toBe(true);
    expect(
      courtEndAnswerOutdated(null, { playerOne: "A B", playerTwo: "C D" }),
    ).toBe(false);
  });

  test("changing the subject into or out of Scouting clears it", async () => {
    // Out: answered for two typed players, then the match becomes one of ours.
    const out = await scoutingWizard();
    out.current.handleInputChange("initialTopPlayerIsPlayer1", true);
    out.render();
    const ours = out.current.whoPlayed.roster?.[0];
    expect(ours).toBeTruthy();
    out.current.whoPlayed.choose({
      kind: "roster",
      playerId: ours!.playerId,
      name: ours!.name,
    });
    out.render();
    expect(out.current.whoPlayed.subject?.kind).toBe("roster");
    expect(out.current.formData.initialTopPlayerIsPlayer1).toBeUndefined();

    // In: answered for one of ours, then it becomes scouting film.
    out.current.handleInputChange("initialTopPlayerIsPlayer1", false);
    out.render();
    expect(out.current.formData.initialTopPlayerIsPlayer1).toBe(false);
    out.current.whoPlayed.choose({ kind: "scouting" });
    out.render();
    expect(out.current.formData.initialTopPlayerIsPlayer1).toBeUndefined();

    // Choosing Scouting again is not a change of kind: the answer stays.
    out.current.handleInputChange("initialTopPlayerIsPlayer1", true);
    out.render();
    out.current.whoPlayed.choose({ kind: "scouting" });
    out.render();
    expect(out.current.formData.initialTopPlayerIsPlayer1).toBe(true);
  });

  test("a played match never runs the rule: its names can change under an answer", async () => {
    const h = uploadWizardHarness({ team: true });
    await h.flush();
    const ours = h.current.whoPlayed.roster?.[0];
    h.current.whoPlayed.choose({
      kind: "roster",
      playerId: ours!.playerId,
      name: ours!.name,
    });
    h.render();
    h.current.handleInputChange("opponentName", "Pat Rival");
    h.render();
    h.current.handleInputChange("initialTopPlayerIsPlayer1", true);
    h.render();
    h.current.handleInputChange("opponentName", "Pat Rivals");
    h.render();
    expect(h.current.formData.initialTopPlayerIsPlayer1).toBe(true);
  });
});
