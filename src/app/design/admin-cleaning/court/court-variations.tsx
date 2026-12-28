"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import { Link2 } from "lucide-react";
import { LabelPlaceCourt } from "@/components/admin/labels/label-place-court";
import { CleanCourtOverlay } from "@/components/dashboard/matches/match-detail/film/clean/clean-court-overlay";
import { hitterFarAt } from "@/components/dashboard/matches/match-detail/film/clean/clean-ends";
import {
  CLEAN_COURT,
  COURT_LENGTH_M,
  DOUBLES_WIDTH_M,
  courtPercent,
} from "@/components/dashboard/matches/match-detail/film/film-court";
import { Checkbox } from "@/components/ui/checkbox";
import type { MatchShot } from "@/lib/data/match-points-server";
import { NAMES, fixtureGame } from "../fixture";
import { filmShot } from "../proposed-court";

/** The console's court panel on a 1440 × 900 screen, inside its padding. */
const PANEL = { width: 800, height: 450, pad: 12 };
const ROWS = fixtureGame();
/** The rally the page shows: its serve, return and forehand. */
const POINT = ROWS[0];
const START = POINT.shots.map((s, i) => filmShot(s, i + 1));
const NONE: ReadonlyMap<string, MatchShot> = new Map();

type State = "picked" | "extras" | "unlinked" | "running";
/** Shot 3 is picked in these: the one shot 4 is linked to, or was. */
const onThird = (state: State) => state === "extras" || state === "unlinked";

/* Check match's own inks (`film-court-card.tsx`). */
const LINE = "rgba(255,255,255,0.24)";
const OUTER = "rgba(255,255,255,0.34)";
const NET = "rgba(255,255,255,0.6)";
const SURFACE = "rgba(214,228,249,0.07)";
const GUIDE = "rgba(255,255,255,0.2)";
const QUIET = "rgba(255,255,255,0.6)";

const SINGLES = 8.23 / 2;
const SERVICE = 6.4;

/** Its lines, in the same proportions, `side` metres of run-off each side. */
function Drawing({
  height,
  side = 2,
  guides,
  state,
}: {
  height: number;
  side?: number;
  /** How far past the drawing's edges the depth lines run, px. */
  guides: number;
  state: State;
}) {
  const [shots, setShots] = useState(() =>
    // Unlinked: the landing was moved off the spot shot 4 was hit from.
    state === "unlinked"
      ? START.map((s, i) =>
          i === 2 ? { ...s, landingX: 2.4, landingY: 17.6 } : s,
        )
      : START,
  );
  const scale = height / CLEAN_COURT.height;
  const perMetre =
    (CLEAN_COURT.width *
      scale *
      (CLEAN_COURT.box.right - CLEAN_COURT.box.left)) /
    100 /
    DOUBLES_WIDTH_M;
  const width = (DOUBLES_WIDTH_M + 2 * side) * perMetre;
  const edge = ((side * perMetre) / width) * 100;
  const box = { ...CLEAN_COURT.box, left: edge, right: 100 - edge };
  const at = (x: number, y: number) => courtPercent(x, y, true, box);
  const half = DOUBLES_WIDTH_M / 2;
  const far = COURT_LENGTH_M;
  const mid = far / 2;
  const across = (y: number, x: number, ink: string): CSSProperties => ({
    left: `${at(-x, y).x}%`,
    right: `${at(-x, y).x}%`,
    top: `${at(0, y).y}%`,
    height: 1,
    background: ink,
  });
  const down = (x: number, from: number, to: number): CSSProperties => ({
    left: `${at(x, 0).x}%`,
    top: `${at(0, to).y}%`,
    bottom: `${100 - at(0, from).y}%`,
    width: 1,
    background: LINE,
  });
  const lines: CSSProperties[] = [
    {
      left: `${at(-half, 0).x}%`,
      right: `${at(-half, 0).x}%`,
      top: `${at(0, far).y}%`,
      bottom: `${100 - at(0, 0).y}%`,
      border: `1px solid ${OUTER}`,
      background: SURFACE,
    },
    down(-SINGLES, 0, far),
    down(SINGLES, 0, far),
    across(mid - SERVICE, SINGLES, LINE),
    across(mid + SERVICE, SINGLES, LINE),
    down(0, mid - SERVICE, mid + SERVICE),
    across(mid, half + 0.5, NET),
  ];
  const picked = state === "running" ? START[1] : shots[onThird(state) ? 2 : 0];
  const change = (id: string, next: Partial<MatchShot>) =>
    setShots((all) => all.map((s) => (s.id === id ? { ...s, ...next } : s)));
  return (
    <div className="relative shrink-0" style={{ width, height }}>
      {lines.map((style, i) => (
        <span key={i} aria-hidden="true" className="absolute" style={style} />
      ))}
      {[-2, -4, far + 2, far + 4].map((y) => (
        <span
          key={y}
          aria-hidden="true"
          className="tabular pointer-events-none absolute flex h-0 items-center gap-1.5 whitespace-nowrap"
          style={{
            left: -guides,
            right: -guides,
            top: `${at(0, y).y}%`,
            fontSize: 10,
            color: QUIET,
          }}
        >
          {y < 0 ? -y : y - far} m
          <span
            className="h-0 flex-1 border-t border-dashed"
            style={{ borderColor: GUIDE }}
          />
        </span>
      ))}
      <div className={state === "running" ? "pointer-events-none" : undefined}>
        <CleanCourtOverlay
          shots={state === "running" ? START.slice(0, 2) : [picked]}
          hitterFar={state === "running" ? true : hitterFarAt(ROWS, picked.id)}
          originals={NONE}
          selectedId={picked.id}
          youIsPlayer1
          youLow
          box={box}
          onPlace={(id, end, p) =>
            change(
              id,
              end === "contact"
                ? { contactX: p.x, contactY: p.y }
                : { landingX: p.x, landingY: p.y, result: "In" },
            )
          }
          onNet={(id, x) =>
            change(id, { landingX: x, landingY: mid - 0.3, result: "Net" })
          }
        />
      </div>
    </div>
  );
}

const titleOf = (state: State) =>
  state === "running"
    ? "Point 13"
    : `${onThird(state) ? "Shot 3 · Forehand" : "Shot 1 · First serve"} · ${NAMES.p1}`;

function Title({ state }: { state: State }) {
  return (
    <span className="truncate text-[13px] leading-5 font-medium text-white">
      {titleOf(state)}
    </span>
  );
}

function Legend() {
  return (
    <span
      className="inline-flex items-center gap-3 text-[11px] leading-4"
      style={{ color: QUIET }}
    >
      <span className="inline-flex items-center gap-[5px]">
        <span
          aria-hidden="true"
          className="box-border size-[7px] rounded-full border border-current"
        />
        Hit
      </span>
      <span className="inline-flex items-center gap-[5px]">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
        Lands
      </span>
    </span>
  );
}

/** Only while it is about something: the landing was off screen. */
function Estimate({ checked = true }: { checked?: boolean }) {
  const [on, setOn] = useState(checked);
  return (
    <label className="inline-flex cursor-pointer items-center gap-[7px] text-[11px] leading-4 text-white/75">
      <Checkbox checked={on} onChange={setOn} />
      Landing is an estimate
    </label>
  );
}

/** Only when the next shot is a volley or an overhead; never on a serve. */
function NextLink({ linked = true }: { linked?: boolean }) {
  const [on, setOn] = useState(linked);
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => setOn(!on)}
      className={`inline-flex h-6 cursor-pointer items-center gap-[5px] rounded-[6px] px-2 text-[11px] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none ${on ? "bg-white/[0.16] text-white" : "text-white/70 hover:bg-white/[0.08]"}`}
    >
      <Link2 className="size-[13px]" strokeWidth={1.6} aria-hidden="true" />
      {on ? "Linked to shot 4" : "Link to shot 4"}
    </button>
  );
}

function Panel({ children, name }: { children: ReactNode; name: string }) {
  return (
    <div
      data-board={name}
      className="relative box-border shrink-0 overflow-hidden bg-black [--rail-amber:rgba(252,211,77,1)]"
      style={{
        width: PANEL.width,
        height: PANEL.height,
        padding: PANEL.pad,
      }}
    >
      {children}
    </div>
  );
}

/** What stays beside the court when it applies, bottom left. */
function Extras() {
  return (
    <span className="absolute bottom-3 left-4 flex flex-col items-start gap-2">
      <NextLink />
      <Estimate />
    </span>
  );
}

/** A: Check match's card itself, as tall as the panel. */
function CardCourt({ state }: { state: State }) {
  return (
    <Panel name={`A-${state}`}>
      <div className="mx-auto flex h-full w-fit flex-col gap-2 rounded-[var(--radius-element)] bg-white/[0.06] px-3 py-2">
        <Title state={state} />
        <Drawing height={354} guides={0} state={state} />
        <span className="flex items-center justify-between">
          <Legend />
          <span className="mono text-[11px] leading-4" style={{ color: QUIET }}>
            {state === "running" ? "0–0" : "In"}
          </span>
        </span>
      </div>
      {state === "extras" ? <Extras /> : null}
    </Panel>
  );
}

/** B: the same court with no card, and one line of words beside it. */
function OpenCourt({ state }: { state: State }) {
  return (
    <Panel name={`B-${state}`}>
      <div className="flex h-full justify-center">
        <Drawing height={426} guides={0} state={state} />
      </div>
      <span className="absolute top-3 left-4 flex max-w-[230px] flex-col">
        <Title state={state} />
      </span>
      {state === "extras" ? <Extras /> : null}
    </Panel>
  );
}

/** C: a line of words on top, and the depth lines as wide as a ball can be placed. */
function WideCourt({ state }: { state: State }) {
  return (
    <Panel name={`C-${state}`}>
      <div className="flex h-5 items-center gap-4 px-1">
        <Title state={state} />
        {onThird(state) ? (
          <span className="ml-auto flex items-center gap-4">
            <Estimate checked={state === "extras"} />
            <NextLink linked={state === "extras"} />
          </span>
        ) : null}
      </div>
      <div className="mt-2 flex justify-center">
        <Drawing height={398} side={5.5} guides={0} state={state} />
      </div>
    </Panel>
  );
}

function Now() {
  return (
    <Panel name="Now">
      <div className="flex h-full">
        <LabelPlaceCourt
          points={ROWS}
          point={POINT}
          names={NAMES}
          placement={{
            shotId: POINT.shots[0].id,
            target: "contact",
            half: "near",
            flipped: false,
          }}
          onLandingLink={() => {}}
          onEstimate={() => {}}
          onPlace={() => {}}
          onNet={() => {}}
        />
      </div>
    </Panel>
  );
}

const VARIATIONS = [
  {
    name: "A · Check match card",
    note: "The Check match card, sized to the panel. Title, key and call sit inside it.",
    Court: CardCourt,
  },
  {
    name: "B · Court only",
    note: "The same court with no card and no key. The pointer says Hit or Lands.",
    Court: OpenCourt,
  },
  {
    name: "C · Wide lines",
    note: "The same court, one title row, depth lines as wide as you can place a ball.",
    Court: WideCourt,
  },
];
const STATES: [State, string][] = [
  ["picked", "Shot picked: click or drag to try it"],
  ["extras", "When shot 4 is a volley, and the landing is an estimate"],
  ["running", "Film running, no shot picked"],
];
/** Drawn for C alone, the one being refined. */
const UNLINKED: [State, string] = [
  "unlinked",
  "Not linked: the landing has its own spot",
];

export function CourtVariations() {
  return (
    <main className="min-h-dvh bg-[var(--surface-dark-hover)] p-8 font-sans text-white">
      <h1 className="text-[16px] leading-6 font-medium">
        Label court variations
      </h1>
      <div className="mt-6 flex flex-col gap-10">
        <section>
          <h2 className="mb-3 text-[14px] leading-5 font-medium">Now</h2>
          <Now />
        </section>
        {VARIATIONS.map(({ name, note, Court }) => (
          <section key={name}>
            <h2 className="text-[14px] leading-5 font-medium">{name}</h2>
            <p className="text-[13px] leading-5 text-white/70">{note}</p>
            <div className="mt-3 flex gap-6 overflow-x-auto pb-3">
              {(Court === WideCourt ? [...STATES, UNLINKED] : STATES).map(
                ([state, says]) => (
                  <figure key={state} className="shrink-0">
                    <Court state={state} />
                    <figcaption className="mt-2 text-[12px] text-white/65">
                      {says}
                    </figcaption>
                  </figure>
                ),
              )}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
