"use client";

import { useState, type ReactNode } from "react";
import { ArrowUpDown, Check, ChevronDown, ChevronRight } from "lucide-react";
import { PersonAvatar } from "@/components/ui/person-avatar";
import { formatPair } from "@/lib/services/labels/set-scores";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";
import { farSideOf } from "@/components/admin/labels/label-upload-card";
import { formatMatchDayMedium } from "@/lib/data/match-day";
import { FACES } from "./faces";
import { FilmStill } from "./film-still";
import {
  Film,
  SIDES,
  TILE,
  differing,
  leftRows,
  read,
  toneOf,
  uploadFacts,
  type Reading,
} from "./proposed-overview";
import {
  Block,
  Changeable,
  GameStrip,
  LINK,
  MatchFields,
  Stacked,
  VideoBlock,
  offText,
  typeText,
} from "./proposed-overview-lean";
import {
  Board,
  Buttons,
  CloseButton,
  DetailsLink,
  Links,
  Says,
  aboutOf,
  isLabeller,
  longMatch,
  type Case,
} from "./proposed-overview-three";

/**
 * Five more ways to draw the dialog a card opens. Each one leads with a
 * different thing: the score, the video, the list of what is left, the match's
 * details, or the next step. The facts and the buttons are the same in all.
 */

export type Look = "score" | "video" | "list" | "beside" | "steps";

type Shown = { r: Reading; kind: Case; name: string; about: string };

const WIDTH: Record<Look, string> = {
  score: "w-[600px]",
  video: "w-[560px]",
  list: "w-[560px]",
  beside: "w-[900px]",
  steps: "w-[460px]",
};

function Heading({
  name,
  about,
  details,
}: {
  name: string;
  about: string;
  details?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <h2 className="truncate text-[16px] font-medium text-[var(--ink-900)]">
        {name}
      </h2>
      <p className="text-[12px] text-[var(--ink-600)] tabular-nums">{about}</p>
      {details ? (
        <span className="pt-0.5">
          <DetailsLink />
        </span>
      ) : null}
    </div>
  );
}

function Foot({ kind, children }: { kind: Case; children?: ReactNode }) {
  return (
    <div className="flex items-center justify-end gap-4 border-t border-[var(--border-card)] px-6 py-4">
      {children}
      <Links kind={kind} />
      <Buttons kind={kind} size="sm" />
    </div>
  );
}

/** Who has the match, with their picture. A labeller only sees their own. */
function Person({ r, kind }: { r: Reading; kind: Case }) {
  if (isLabeller(kind)) return null;
  const done = kind === "published";
  return (
    <div className="flex items-center gap-2.5 text-[13px] text-[var(--ink-600)] tabular-nums">
      <PersonAvatar
        initials={done ? "MR" : "LK"}
        photoUrl={FACES[done ? "maya-rao" : "lena"]}
        className="size-7"
      />
      <p>
        <span className="text-[var(--ink-900)]">
          {done ? "Published by Maya Rao" : "Lena Kovac"}
        </span>
        {done
          ? `, 6 h ago. ${r.live.changed} of ${r.live.points} points changed.`
          : ", no work in 3 days."}
      </p>
    </div>
  );
}

const cellsOf = (r: Reading, set: number) =>
  r.cells.filter((c) => c.band.setNumber === set);

// ── B: the score ───────────────────────────────────────────────────────────

/** The match as its scoreboard, each set carrying its own work under it. */
function ScoreFirst({ r, kind, about }: Shown) {
  const off = differing(r);
  const three = r.sets.length > 2;
  return (
    <>
      <div className="flex flex-col gap-6 p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-baseline gap-4">
            <p className="text-[13px] text-[var(--ink-600)] tabular-nums">
              {about}
            </p>
            <DetailsLink />
          </div>
          <CloseButton />
        </div>
        <div
          className="grid items-center gap-x-5"
          style={{
            gridTemplateColumns: `minmax(0,1fr) repeat(${r.sets.length}, ${three ? 112 : 148}px)`,
          }}
        >
          {SIDES.map((side, s) => (
            <div key={side} className="contents">
              <h2 className="truncate text-[18px] text-[var(--ink-900)]">
                {r.names[side]}
              </h2>
              {r.sets.map((set) => (
                <span
                  key={set.setNumber}
                  className={cn(
                    "text-[44px] leading-[52px] font-light tabular-nums",
                    set.games[s] > set.games[1 - s]
                      ? "text-[var(--ink-900)]"
                      : "text-[var(--ink-500)]",
                  )}
                >
                  {set.games[s]}
                </span>
              ))}
            </div>
          ))}
          <p className="self-start pt-4 text-[13px] text-[var(--ink-900)] tabular-nums">
            {kind === "published" ? (
              "All clear"
            ) : (
              <>
                {r.fix} to fix
                <br />
                <span className="text-[var(--ink-600)]">
                  {r.look} worth a look
                </span>
              </>
            )}
          </p>
          {r.sets.map((set) => {
            const cells = cellsOf(r, set.setNumber);
            const fix = cells.reduce((n, c) => n + c.fix, 0);
            const wrong = off.find((d) => d.set.setNumber === set.setNumber);
            return (
              <div
                key={set.setNumber}
                className="flex flex-col gap-2 self-start pt-5"
              >
                <div className="flex gap-0.5">
                  {cells.map((c) => (
                    <span
                      key={c.band.gameNumber}
                      className={cn(
                        "h-3 min-w-0 flex-1 rounded-[2px]",
                        TILE[toneOf(c)],
                      )}
                    />
                  ))}
                </div>
                <p className="text-[12px] leading-[18px] text-[var(--ink-600)] tabular-nums">
                  {fix
                    ? `${fix} to fix`
                    : kind === "published"
                      ? null
                      : "Clear"}
                  {wrong ? (
                    <>
                      <br />
                      <span className="text-[var(--ink-900)]">
                        Entered {wrong.record}
                      </span>
                    </>
                  ) : null}
                </p>
              </div>
            );
          })}
        </div>
        <Person r={r} kind={kind} />
      </div>
      <Foot kind={kind} />
    </>
  );
}

// ── C: the video ───────────────────────────────────────────────────────────

/** The first frame, with the match's games laid out under it as a timeline. */
function VideoFirst({ r, kind, name, about }: Shown) {
  return (
    <>
      <div className="relative overflow-hidden rounded-t-[var(--radius-card)] [&_svg[role=img]]:h-[230px]">
        <Film r={r} />
        <span className="absolute top-3 right-4 rounded-[var(--radius-button)] bg-[var(--surface-card)] [&>button]:m-0">
          <CloseButton />
        </span>
      </div>
      <div className="flex gap-3 px-6 pt-4">
        {r.sets.map((set) => {
          const cells = cellsOf(r, set.setNumber);
          return (
            <div
              key={set.setNumber}
              className="flex min-w-0 flex-col gap-1.5"
              style={{ flex: cells.length }}
            >
              <div className="flex gap-0.5">
                {cells.map((c) => (
                  <span
                    key={c.band.gameNumber}
                    className={cn(
                      "h-4 min-w-0 flex-1 rounded-[3px]",
                      TILE[toneOf(c)],
                    )}
                  />
                ))}
              </div>
              <p className="flex justify-between text-[12px] text-[var(--ink-600)] tabular-nums">
                Set {set.setNumber}
                <span className="text-[var(--ink-900)]">
                  {formatPair(set.games)}
                </span>
              </p>
            </div>
          );
        })}
      </div>
      <div className="flex flex-col gap-5 px-6 pt-5 pb-6">
        <Heading name={name} about={about} details />
        <Says r={r} kind={kind} />
      </div>
      <Foot kind={kind} />
    </>
  );
}

// ── D: what is left ────────────────────────────────────────────────────────

/** Every kind of work left, once. A row opens labelling at the first of them. */
function LeftRows({ r }: { r: Reading }) {
  const rows =
    r.state === "working"
      ? leftRows(r)
      : [
          ["Points", `${r.live.points}`],
          ["Points changed by hand", `${r.live.changed}`],
          ["Shots", `${r.live.shots}`],
          [
            "Forced and unforced errors",
            `${r.live.forced} and ${r.live.unforced}`,
          ],
        ].map(([what, where]) => ({ tone: null, what, where }));
  return (
    <ul className="-mx-3 flex flex-col">
      {rows.map(({ tone, what, where }) => {
        const text = (
          <>
            <span className="shrink-0 text-[var(--ink-900)]">{what}</span>
            <span className="min-w-0 flex-1 truncate text-right text-[var(--ink-600)] tabular-nums">
              {where}
            </span>
          </>
        );
        const line = "flex h-10 w-full items-center gap-3 px-3 text-[13px]";
        return (
          <li key={what + tone} className={tone ? undefined : line}>
            {tone ? (
              <button
                type="button"
                className={cn(
                  line,
                  "cursor-pointer rounded-[var(--radius-button)] text-left hover:bg-[var(--surface-subtle)]",
                )}
              >
                <span
                  role="img"
                  aria-label={tone === "fix" ? "To fix" : "Worth a look"}
                  className={cn("size-3 shrink-0 rounded-[3px]", TILE[tone])}
                />
                {text}
                <ChevronRight
                  className="size-3.5 shrink-0 text-[var(--ink-400)]"
                  strokeWidth={1.8}
                  aria-hidden
                />
              </button>
            ) : (
              text
            )}
          </li>
        );
      })}
    </ul>
  );
}

function ListFirst({ r, kind, name, about }: Shown) {
  return (
    <>
      <div className="flex flex-col gap-5 p-6 pb-3">
        <div className="flex items-start justify-between gap-4">
          <Heading name={name} about={about} details />
          <CloseButton />
        </div>
        <Says r={r} kind={kind} />
        <LeftRows r={r} />
      </div>
      <Foot kind={kind} />
    </>
  );
}

/** One line for each kind of detail, as what is left has one for each problem. */
export type DetailsCase =
  "edit" | "menu" | "players" | "published-edit" | "labeller-edit";

type Line = {
  what: ReactNode;
  value: string;
  edit: boolean;
  /** What the line opens: each value on its own, some of them only read. */
  open?: ReactNode;
};

function Popover({ children }: { children: ReactNode }) {
  return (
    <div className="absolute top-10 right-0 z-10 flex w-[300px] flex-col gap-1 rounded-[var(--radius-dropdown)] border border-[var(--border-card)] bg-[var(--surface-card)] p-3 shadow-[var(--shadow-dropdown)]">
      {children}
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex h-8 items-center justify-between gap-3 text-[13px]">
      <span className="text-[var(--ink-600)]">{label}</span>
      <Changeable value={value} edit />
    </div>
  );
}

export function ListDetails({
  kind,
  frame,
}: {
  kind: DetailsCase;
  frame: (children: ReactNode) => ReactNode;
}) {
  const base: Case =
    kind === "published-edit"
      ? "published"
      : kind === "labeller-edit"
        ? "labeller"
        : "working";
  const [r] = useState(() =>
    read(
      base === "published" ? "published" : "working",
      isLabeller(base) ? "labeller" : "admin",
    ),
  );
  const name = isLabeller(base)
    ? "Your match"
    : `${r.names.p1} vs ${r.names.p2}`;
  const open = base !== "published";
  const admin = open && !isLabeller(base);
  const free = admin && !r.upload.onScheduledLine;
  const fact = new Map(uploadFacts(r).map(([k, v]) => [k, v]));
  const get = (key: string) => fact.get(key) ?? "Not entered";
  const far = farSideOf(r.upload) ?? "p2";
  const near = far === "p1" ? "p2" : "p1";
  const player = (side: "p1" | "p2", end: string): Line => ({
    what: (
      <>
        {r.names[side]}
        <span className="text-[var(--ink-600)]">, {end}</span>
      </>
    ),
    value: get(r.names[side]),
    edit: open,
    open:
      kind === "players" && side === far ? (
        <Popover>
          <FilmStill className="block w-full rounded-[var(--radius-element)]" />
          <div className="flex h-9 items-center justify-between text-[13px]">
            <span className="text-[var(--ink-600)]">Starts at the far end</span>
            <button type="button" className={LINK}>
              Switch players
            </button>
          </div>
          <Field label="Plays" value="Left" />
          <Field label="Backhand" value="Not entered" />
        </Popover>
      ) : null,
  });
  const lines: Line[] = [
    player(far, "far end"),
    player(near, "near end"),
    { what: "Score", value: get("Score"), edit: admin },
    {
      what: "Rules",
      value: `${get("Format")}, ${get("Scoring").toLowerCase()}, lets ${get("Let serves").toLowerCase()}`,
      edit: open,
      open:
        kind === "menu" ? (
          <Popover>
            <Field label="Format" value={get("Format")} />
            <Field label="Scoring" value={get("Scoring")} />
            <Field label="Let serves" value={get("Let serves")} />
          </Popover>
        ) : null,
    },
    { what: "Court", value: get("Court"), edit: free },
    ...(isLabeller(base)
      ? []
      : [
          {
            what: "Event",
            value: `${r.upload.event ?? "Not entered"}, ${r.upload.round ?? "no round"}`,
            edit: free,
          },
          {
            what: "Played",
            value: `${formatMatchDayMedium(r.upload.playedAt ?? "")}, ${typeText(r.upload.matchType).toLowerCase()}`,
            edit: free,
          },
        ]),
    {
      what: "Video",
      value: `${get("Analysed")}, ${get("Camera").toLowerCase()} camera`,
      edit: open,
    },
  ];
  return (
    <>
      {frame(<Board r={r} kind={base} />)}
      <div className="fixed inset-0 z-40 bg-black/50" aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={name}
        className="fixed top-1/2 left-1/2 z-50 flex w-[560px] -translate-x-1/2 -translate-y-1/2 flex-col rounded-[var(--radius-card)] bg-[var(--surface-card)] shadow-lg"
      >
        <div className="flex flex-col gap-5 p-6 pb-3">
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 flex-col gap-0.5">
              <Heading name={name} about={aboutOf(base)} />
              <span className="pt-0.5">
                <button type="button" className={cn(LINK, "text-[12px]")}>
                  {open ? "What is left" : "What was published"}
                </button>
              </span>
            </div>
            <CloseButton />
          </div>
          <div className="flex flex-col gap-1">
            <p className="text-title">Match details</p>
            <p className="text-[13px] text-[var(--ink-600)]">
              {!open
                ? "Reopen the match to change these."
                : admin
                  ? "Click a line to change it. It saves straight away."
                  : "You can change the lines with an arrow. It saves straight away."}
            </p>
          </div>
          <ul className="-mx-3 flex flex-col">
            {lines.map((line, i) => {
              const inside = (
                <>
                  <span className="shrink-0 text-[var(--ink-900)]">
                    {line.what}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-right text-[var(--ink-600)] tabular-nums">
                    {line.value}
                  </span>
                  {open ? (
                    <span className="size-3.5 shrink-0">
                      {line.edit ? (
                        <ChevronDown
                          className="size-3.5 text-[var(--ink-400)]"
                          strokeWidth={1.8}
                          aria-hidden
                        />
                      ) : null}
                    </span>
                  ) : null}
                </>
              );
              const row =
                "flex h-10 w-full items-center gap-3 rounded-[var(--radius-button)] px-3 text-left text-[13px]";
              return (
                <li key={i} className="relative">
                  {line.edit ? (
                    <button
                      type="button"
                      aria-expanded={!!line.open}
                      className={cn(
                        row,
                        "cursor-pointer hover:bg-[var(--surface-subtle)] aria-expanded:bg-[var(--surface-subtle)]",
                      )}
                    >
                      {inside}
                    </button>
                  ) : (
                    <div className={row}>{inside}</div>
                  )}
                  {line.open}
                </li>
              );
            })}
          </ul>
        </div>
        <Foot kind={base} />
      </div>
    </>
  );
}

// ── D with its details ─────────────────────────────────────────────────────

export type TabsCase = Case | "published-edit";

/** The still, and beside it each end: who starts there, and how they play. */
function Ends({ r, open }: { r: Reading; open: boolean }) {
  const far = farSideOf(r.upload) ?? "p2";
  const near = far === "p1" ? "p2" : "p1";
  const hands = new Map(uploadFacts(r).map(([k, v]) => [k, v]));
  return (
    <div className="flex items-stretch gap-5 pb-5">
      <FilmStill className="block w-[232px] shrink-0 rounded-[var(--radius-element)]" />
      <div className="flex min-w-0 flex-1 flex-col justify-between">
        {(
          [
            ["Far end", far],
            ["Near end", near],
          ] as const
        ).map(([end, side]) => (
          <div key={end} className="flex min-w-0 flex-col gap-0.5">
            <p className="truncate text-[13px] text-[var(--ink-900)]">
              {r.names[side]}
              <span className="text-[var(--ink-600)]">
                , {end.toLowerCase()}
              </span>
            </p>
            <Changeable value={hands.get(r.names[side]) ?? ""} edit={open} />
          </div>
        ))}
        {open ? (
          <button type="button" className={cn(LINK, "w-fit")}>
            Switch players
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Everything entered about the match, cut to the width of the list. */
function DetailsTab({ r, menu }: { r: Reading; menu?: boolean }) {
  const open = r.state !== "published";
  const free = open && !r.upload.onScheduledLine;
  const facts = new Map(uploadFacts(r).map((f) => [f[0], f]));
  return (
    <div className="flex flex-col">
      <Ends r={r} open={open} />
      <Block title="Match">
        <div className="grid grid-cols-3 gap-x-5 gap-y-4">
          {["Score", "Scoring", "Format", "Let serves", "Court"].map((key) => {
            const [, value, edit] = facts.get(key)!;
            const locked = key === "Format" || key === "Court" ? !free : false;
            return (
              <div key={key} className="relative">
                <Stacked label={key} value={value} edit={edit && !locked} />
                {menu && key === "Scoring" ? (
                  <div
                    role="menu"
                    className="absolute top-11 left-0 z-10 flex w-40 flex-col rounded-[var(--radius-dropdown)] border border-[var(--border-card)] bg-[var(--surface-card)] p-1 text-[13px] shadow-[var(--shadow-dropdown)]"
                  >
                    {["Ad", "No-ad"].map((option) => (
                      <span
                        key={option}
                        role="menuitemradio"
                        aria-checked={option === value}
                        className="flex h-8 items-center justify-between rounded-[6px] px-2.5"
                      >
                        {option}
                        {option === value ? (
                          <Check
                            className="size-3.5 text-[var(--blue)]"
                            strokeWidth={2}
                            aria-hidden
                          />
                        ) : null}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </Block>
      {r.viewer === "admin" ? (
        <Block title="Event">
          <div className="grid grid-cols-[1.75fr_0.65fr_1fr_0.75fr] gap-x-5">
            {(
              [
                ["Opponent or tournament", r.upload.event ?? "Not entered"],
                ["Round", r.upload.round ?? "Not entered"],
                ["Played", formatMatchDayMedium(r.upload.playedAt ?? "")],
                ["Type", typeText(r.upload.matchType)],
              ] as const
            ).map(([label, value]) => (
              <Stacked key={label} label={label} value={value} edit={free} />
            ))}
          </div>
        </Block>
      ) : null}
      <VideoBlock r={r} open={open} wide />
    </div>
  );
}

/** What is left, and the match's details, as two tabs of one dialog. */
export function ListWithDetails({
  kind,
  frame,
}: {
  kind: TabsCase;
  frame: (children: ReactNode) => ReactNode;
}) {
  const editing = kind.endsWith("edit") || kind === "menu";
  const base: Case = kind === "published-edit" ? "published" : kind;
  const [r] = useState(() => {
    const it = read(
      base === "published"
        ? "published"
        : base === "labeller-ready"
          ? "ready"
          : "working",
      isLabeller(base) ? "labeller" : "admin",
    );
    return base === "long" ? longMatch(it) : it;
  });
  const name = isLabeller(base)
    ? "Your match"
    : `${r.names.p1} vs ${r.names.p2}`;
  const tabs = [
    base === "published" ? "Published" : "Left to do",
    "Match details",
  ];
  return (
    <>
      {frame(<Board r={r} kind={base} />)}
      <div className="fixed inset-0 z-40 bg-black/50" aria-hidden />
      {/* Held from the top, so the tabs stay put when the length changes. */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label={name}
        className="fixed top-[72px] left-1/2 z-50 flex w-[560px] -translate-x-1/2 flex-col rounded-[var(--radius-card)] bg-[var(--surface-card)] shadow-lg"
      >
        <div className="flex items-start justify-between gap-4 px-6 pt-6 pb-3">
          <Heading name={name} about={aboutOf(base)} />
          <CloseButton />
        </div>
        <div
          role="tablist"
          aria-label="Match"
          className="flex gap-6 border-b border-[var(--border-card)] px-6"
        >
          {tabs.map((tab, i) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={(i === 1) === editing}
              className="-mb-px cursor-pointer border-b-2 border-transparent py-2.5 text-[13px] text-[var(--ink-600)] hover:text-[var(--ink-900)] aria-selected:border-[var(--blue)] aria-selected:font-medium aria-selected:text-[var(--ink-900)]"
            >
              {tab}
            </button>
          ))}
        </div>
        <div
          role="tabpanel"
          className={cn(
            "flex flex-col gap-4 px-6 pt-5",
            editing ? "pb-6" : "pb-3",
          )}
        >
          {editing ? (
            <DetailsTab r={r} menu={kind === "menu"} />
          ) : (
            <>
              <Says r={r} kind={base} />
              <LeftRows r={r} />
            </>
          )}
        </div>
        <Foot kind={base} />
      </div>
    </>
  );
}

// ── E: the details beside it ───────────────────────────────────────────────

/** The match on the left, everything entered about it on the right. */
function DetailsBeside({ r, kind, name, about }: Shown) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_440px]">
      <div className="flex flex-col gap-6 p-6">
        <Heading name={name} about={about} />
        <div className="relative overflow-hidden rounded-[var(--radius-element)]">
          <Film r={r} />
          {kind === "published" ? null : (
            <button
              type="button"
              className={cn(
                advButton("outline", "sm"),
                "absolute right-3 bottom-3",
              )}
            >
              <ArrowUpDown className="size-3.5" strokeWidth={1.6} aria-hidden />
              Switch players
            </button>
          )}
        </div>
        <Says r={r} kind={kind} />
        <GameStrip r={r} />
        <div className="mt-auto flex flex-col gap-4 [&>div:first-child]:w-full [&>div:first-child>button]:flex-1">
          <Buttons kind={kind} size="md" />
          <Links kind={kind} />
        </div>
      </div>
      <div className="flex flex-col gap-4 border-l border-[var(--border-card)] p-6">
        <div className="flex items-start justify-between">
          <h3 className="text-[14px] font-medium text-[var(--ink-900)]">
            Match details
          </h3>
          <CloseButton />
        </div>
        <MatchFields r={r} bare />
      </div>
    </div>
  );
}

// ── F: the next step ───────────────────────────────────────────────────────

/** Each thing you can do, with the one fact that decides it. */
function StepsFirst({ r, kind, name, about }: Shown) {
  const fact = new Map(uploadFacts(r).map(([k, v]) => [k, v]));
  const details = [fact.get("Score"), fact.get("Scoring"), fact.get("Court")]
    .filter(Boolean)
    .join(" · ");
  const left = `${r.fix} to fix, ${r.look} worth a look`;
  const steps: [string, string][] =
    kind === "published"
      ? [
          [
            "Mark checked",
            `${r.live.changed} of ${r.live.points} points changed`,
          ],
          ["Send back", "Maya Rao gets your note"],
          ["View labelling", "Published 6 h ago, 3 h late"],
          ["Match details", details],
          ["Player report", "What the player sees now"],
        ]
      : [
          [isLabeller(kind) ? "Continue labelling" : "Open labelling", left],
          ["Publish", offText(r).replace(/\.$/, "")],
          ...(isLabeller(kind)
            ? []
            : ([["Change labeller", "Lena Kovac, no work in 3 days"]] as [
                string,
                string,
              ][])),
          ["Match details", details],
          ...(isLabeller(kind)
            ? []
            : ([["Player report", "What the player sees now"]] as [
                string,
                string,
              ][])),
        ];
  return (
    <div className="flex flex-col gap-4 p-6 pb-3">
      <div className="flex items-start justify-between gap-4">
        <Heading name={name} about={about} />
        <CloseButton />
      </div>
      <ul className="-mx-3 flex flex-col gap-0.5">
        {steps.map(([what, why], i) => (
          <li key={what}>
            <button
              type="button"
              className={cn(
                "flex w-full cursor-pointer items-center gap-3 rounded-[var(--radius-element)] px-3 py-2.5 text-left",
                i === 0
                  ? "bg-[color-mix(in_oklab,var(--blue)_10%,white)]"
                  : "hover:bg-[var(--surface-subtle)]",
              )}
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="text-[14px] font-medium text-[var(--ink-900)]">
                  {what}
                </span>
                <span className="truncate text-[13px] text-[var(--ink-600)] tabular-nums">
                  {why}
                </span>
              </span>
              <ChevronRight
                className={cn(
                  "size-4 shrink-0",
                  i === 0 ? "text-[var(--blue)]" : "text-[var(--ink-400)]",
                )}
                strokeWidth={1.8}
                aria-hidden
              />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const DRAWN: Record<Look, (shown: Shown) => ReactNode> = {
  score: ScoreFirst,
  video: VideoFirst,
  list: ListFirst,
  beside: DetailsBeside,
  steps: StepsFirst,
};

export function DialogDirection({
  look,
  kind,
  frame,
}: {
  look: Look;
  kind: Case;
  frame: (children: ReactNode) => ReactNode;
}) {
  const [r] = useState(() => {
    const it = read(
      kind === "published"
        ? "published"
        : kind === "labeller-ready"
          ? "ready"
          : "working",
      isLabeller(kind) ? "labeller" : "admin",
    );
    return kind === "long" ? longMatch(it) : it;
  });
  const name = isLabeller(kind)
    ? "Your match"
    : `${r.names.p1} vs ${r.names.p2}`;
  const Inside = DRAWN[look];
  return (
    <>
      {frame(<Board r={r} kind={kind} />)}
      <div className="fixed inset-0 z-40 bg-black/50" aria-hidden />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={name}
        className={cn(
          "fixed top-1/2 left-1/2 z-50 flex -translate-x-1/2 -translate-y-1/2 flex-col rounded-[var(--radius-card)] bg-[var(--surface-card)] shadow-lg",
          WIDTH[look],
        )}
      >
        <Inside r={r} kind={kind} name={name} about={aboutOf(kind)} />
      </div>
    </>
  );
}
