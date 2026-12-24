"use client";

import { useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronRight,
  X,
} from "lucide-react";
import { AdminPage } from "@/components/admin/admin-page";
import { PersonAvatar } from "@/components/ui/person-avatar";
import { farSideOf } from "@/components/admin/labels/label-upload-card";
import { MATCH_TYPE_OPTIONS } from "@/lib/matches/match-type";
import { formatMatchDayMedium } from "@/lib/data/match-day";
import { formatClock } from "@/lib/services/labels/upload-edits";
import { formatPair } from "@/lib/services/labels/set-scores";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";
import { ConsoleScene, Into, RAIL_HEADER } from "./console-scene";
import { FACES } from "./faces";
import { FilmStill } from "./film-still";
import { MINE, ROWS, type MineRow, type StateRow } from "./fixture";
import { ProposedAdminLanes } from "./proposed-admin";
import { ProposedLabeller } from "./proposed-labeller";
import {
  CARD,
  Film,
  Header,
  Legend,
  SIDES,
  TILE,
  differing,
  leftRows,
  read,
  toneOf,
  uploadFacts,
  type OverviewState,
  type Reading,
} from "./proposed-overview";

/**
 * The overview, made to be passed through. Most visits press Open labelling
 * within seconds and leave the rest of the page alone, so each of these keeps
 * the four ways on (label, publish, report, back) and folds the upload away.
 */

export const LINK =
  "cursor-pointer text-[13px] font-medium text-[var(--blue)] hover:text-[var(--blue-hover)]";

/** The set that misses its score, as one sentence. */
export const offText = (r: Reading) =>
  differing(r)
    .map(
      (d) =>
        `Set ${d.set.setNumber} is labelled ${d.labelled}, entered ${d.record}.`,
    )
    .join(" ");

/** A set's games in the order they were played, one small block each. */
export function GameStrip({ r, tall }: { r: Reading; tall?: boolean }) {
  // Every set is cut to the longest one's columns, so a game is the same width
  // in a 6–3 set as in a 7–6 beside it, and a longer set reads as longer.
  const longest = Math.max(
    ...r.sets.map(
      (set) => r.cells.filter((c) => c.band.setNumber === set.setNumber).length,
    ),
  );
  return (
    <div className="flex flex-col gap-3">
      {r.sets.map((set) => (
        <div key={set.setNumber} className="flex items-center gap-4">
          <span className="w-9 shrink-0 text-[12px] text-[var(--ink-600)]">
            Set {set.setNumber}
          </span>
          <div
            className="grid min-w-0 flex-1 gap-1"
            style={{
              gridTemplateColumns: `repeat(${longest}, minmax(0, 1fr))`,
            }}
          >
            {r.cells
              .filter((c) => c.band.setNumber === set.setNumber)
              .map((c) => (
                <span
                  key={c.band.gameNumber}
                  className={cn(
                    "rounded-[4px]",
                    tall ? "h-8" : "h-5",
                    TILE[toneOf(c)],
                  )}
                />
              ))}
          </div>
          <span className="w-8 shrink-0 text-right text-[13px] text-[var(--ink-900)] tabular-nums">
            {formatPair(set.games)}
          </span>
        </div>
      ))}
    </div>
  );
}

/** The upload in one line, for the few times it has to change. */
function UploadLine({ r, className }: { r: Reading; className?: string }) {
  const facts = new Map(
    uploadFacts(r).map(([label, value]) => [label, value] as const),
  );
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-6 text-[13px]",
        className,
      )}
    >
      <p className="min-w-0 truncate text-[var(--ink-600)]">
        {[
          `Entered ${facts.get("Score")}`,
          facts.get("Scoring"),
          facts.get("Format"),
          facts.get("Court"),
          `${facts.get("Camera")} camera`,
        ].join(" · ")}
      </p>
      <button
        type="button"
        className="flex shrink-0 cursor-pointer items-center gap-1 font-medium text-[var(--ink-700)] hover:text-[var(--ink-900)]"
      >
        Upload details
        <ChevronDown className="size-3.5" strokeWidth={1.8} aria-hidden />
      </button>
    </div>
  );
}

// ── C: one screen ──────────────────────────────────────────────────────────

/** Proposed C: the film, what is left, one button. Nothing to scroll. */
export function OverviewOneScreen() {
  const [r] = useState(() => read("working", "admin"));
  return (
    <AdminPage className="gap-7">
      <Header r={r} bare />
      <section className={CARD}>
        <div className="grid grid-cols-[640px_minmax(0,1fr)]">
          <Film r={r} />
          <div className="flex min-w-0 flex-col justify-between gap-6 p-8">
            <div className="flex flex-col gap-1.5">
              <h2 className="text-title-lg">
                {r.fix} to fix, {r.look} worth a look
              </h2>
              <p className="text-body">{offText(r)}</p>
            </div>
            <div className="flex flex-col gap-4">
              <GameStrip r={r} tall />
              <Legend />
            </div>
            <div className="flex flex-col gap-4">
              <button
                type="button"
                className={cn(advButton("primary", "lg"), "w-full")}
              >
                Open labelling
              </button>
              <div className="flex items-center justify-between">
                <button type="button" className={LINK}>
                  Match report
                </button>
                <button type="button" className={LINK}>
                  Publish as it is
                </button>
              </div>
            </div>
          </div>
        </div>
        <UploadLine
          r={r}
          className="border-t border-[var(--border-card)] px-6 py-4"
        />
      </section>
    </AdminPage>
  );
}

// ── D: the scoreboard ──────────────────────────────────────────────────────

/** Proposed D: the match as its score, with the work marked under each set. */
export function OverviewScoreboard() {
  const [r] = useState(() => read("working", "admin"));
  return (
    <AdminPage className="gap-7">
      <Header r={r} bare actions />
      <section className={cn(CARD, "flex flex-col")}>
        <div className="grid grid-cols-[minmax(0,1fr)_300px_300px] gap-x-12 px-10 pt-10 pb-9">
          <span />
          {r.sets.map((set) => (
            <span
              key={set.setNumber}
              className="pb-2 text-[13px] text-[var(--ink-600)]"
            >
              Set {set.setNumber}
            </span>
          ))}
          {SIDES.map((side, s) => (
            <div key={side} className="contents">
              <span className="self-center truncate text-[24px] font-light text-[var(--ink-900)]">
                {r.names[side]}
              </span>
              {r.sets.map((set) => (
                <span
                  key={set.setNumber}
                  className={cn(
                    "text-[72px] leading-[84px] font-light tabular-nums",
                    set.games[s] > set.games[1 - s]
                      ? "text-[var(--ink-900)]"
                      : "text-[var(--ink-400)]",
                  )}
                >
                  {set.games[s]}
                </span>
              ))}
            </div>
          ))}
          <div className="flex flex-col justify-end pt-6">
            {(
              [
                ["fix", `${r.fix} to fix`],
                ["look", `${r.look} worth a look`],
              ] as const
            ).map(([tone, text]) => (
              <span
                key={tone}
                className="flex h-7 items-center gap-2.5 text-[15px] text-[var(--ink-900)]"
              >
                <span
                  aria-hidden
                  className={cn("size-3 rounded-[3px]", TILE[tone])}
                />
                {text}
              </span>
            ))}
          </div>
          {r.sets.map((set, i) => {
            const cells = r.cells.filter(
              (c) => c.band.setNumber === set.setNumber,
            );
            const off = differing(r).find(
              (d) => d.set.setNumber === set.setNumber,
            );
            const fix = cells.reduce((n, c) => n + c.fix, 0);
            return (
              <div key={i} className="flex flex-col gap-3 pt-6">
                <div className="flex gap-1">
                  {cells.map((c) => (
                    <button
                      key={c.band.gameNumber}
                      type="button"
                      aria-label={`Set ${set.setNumber}, game ${c.band.gameInSet}`}
                      className={cn(
                        "h-6 flex-1 cursor-pointer rounded-[4px]",
                        TILE[toneOf(c)],
                      )}
                    />
                  ))}
                </div>
                <span
                  className={cn(
                    "text-[13px]",
                    off
                      ? "font-medium text-[var(--warning-text)]"
                      : "text-[var(--ink-600)]",
                  )}
                >
                  {off ? `${off.record} was entered` : `${fix} to fix`}
                </span>
              </div>
            );
          })}
        </div>
        <UploadLine
          r={r}
          className="border-t border-[var(--border-card)] px-10 py-4"
        />
      </section>
    </AdminPage>
  );
}

// ── E: beside the board ────────────────────────────────────────────────────

export const OPEN_ROW: Record<"working" | "published", StateRow> = {
  working: {
    ...ROWS.quiet,
    player2Name: "Elena Vargas",
    open: { amber: 13, grey: 9 },
  },
  published: { ...ROWS.late, player2Name: "Elena Vargas" },
};

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="flex flex-col">
      {rows.map(([label, value]) => (
        <div
          key={label}
          className="flex h-9 items-center justify-between gap-4 text-[13px]"
        >
          <dt className="shrink-0 text-[var(--ink-600)]">{label}</dt>
          <dd className="min-w-0 truncate text-[var(--ink-900)] tabular-nums">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The panel a match opens in, beside either board. */
function Panel({
  title,
  about,
  r,
  footer,
  children,
}: {
  title: string;
  about: string;
  r: Reading;
  footer: ReactNode;
  children: ReactNode;
}) {
  return (
    <aside
      aria-label={title}
      className="fixed inset-y-0 right-0 z-40 flex w-[420px] flex-col border-l border-[var(--border-card)] bg-[var(--surface-card)] shadow-[var(--shadow-dropdown)]"
    >
      <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-4">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="text-title truncate">{title}</h2>
          <p className="truncate text-[12px] text-[var(--ink-600)] tabular-nums">
            {about}
          </p>
        </div>
        <button
          type="button"
          aria-label="Close"
          className="-mr-1.5 grid size-8 shrink-0 cursor-pointer place-items-center rounded-[var(--radius-button)] text-[var(--ink-600)] hover:bg-[var(--surface-subtle)]"
        >
          <X className="size-4" strokeWidth={1.6} aria-hidden />
        </button>
      </div>
      <Film r={r} />
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-hidden px-6 pt-5">
        {children}
        <button
          type="button"
          className="flex h-11 shrink-0 cursor-pointer items-center justify-between border-t border-[var(--border-card)] text-[13px] text-[var(--ink-900)]"
        >
          Upload details
          <ChevronRight
            className="size-3.5 text-[var(--ink-400)]"
            strokeWidth={1.8}
            aria-hidden
          />
        </button>
      </div>
      <div className="flex items-center justify-end gap-2 border-t border-[var(--border-card)] px-6 py-4">
        {footer}
      </div>
    </aside>
  );
}

export const typeText = (type: string | null) =>
  MATCH_TYPE_OPTIONS.find((o) => o.value === type)?.label ??
  type ??
  "Not entered";

/**
 * The upload, in the same panel: Back returns to the match. A value with an
 * arrow changes in place and saves at once; the rest is only read.
 */
type OpenMenu = { label: string; options: string[] };

/** Everything entered at upload, each value with its own menu behind it. */
export function MatchFields({
  r,
  openMenu,
  wide,
  bare,
}: {
  r: Reading;
  /** Without the still and the ends, where they are already drawn. */
  bare?: boolean;
  /** The value whose menu is drawn open, with its choices. */
  openMenu?: OpenMenu;
  /** Two columns, where there is room for them. */
  wide?: boolean;
}) {
  const facts = uploadFacts(r);
  const far = farSideOf(r.upload) ?? "p2";
  const near = far === "p1" ? "p2" : "p1";
  const open = r.state !== "published";
  // A match on a schedule line takes these from the schedule, as today.
  const free = open && !r.upload.onScheduledLine;
  const pick = (label: string) =>
    facts
      .filter((f) => f[0] === label)
      .map(([name, value, edit]): [string, string, boolean?] => [
        name,
        value,
        edit && (free || (name !== "Court" && name !== "Format")),
      ]);
  const hands = facts.slice(0, 2);
  const rules = ["Score", "Scoring", "Format", "Let serves", "Court"].flatMap(
    pick,
  );
  const groupOf = (group: [string, string, boolean?][]) => (
    <dl
      key={group[0][0]}
      className="flex flex-col border-t border-[var(--border-card)] py-2"
    >
      {group.map(([label, value, edit]) => (
        <div
          key={label}
          className="relative flex h-8 items-center justify-between gap-4 text-[13px]"
        >
          <dt className="shrink-0 text-[var(--ink-600)]">{label}</dt>
          <dd className="flex min-w-0 items-center gap-1.5 text-[var(--ink-900)] tabular-nums">
            <span className="truncate">{value}</span>
            {/* The arrow's room is kept, so read and editable values line up. */}
            <span className="size-3 shrink-0">
              {edit ? (
                <ChevronDown
                  className="size-3 text-[var(--ink-400)]"
                  strokeWidth={1.8}
                  aria-hidden
                />
              ) : null}
            </span>
          </dd>
          {openMenu?.label === label ? (
            <div
              role="menu"
              className="absolute top-8 right-0 z-10 flex w-40 flex-col rounded-[var(--radius-dropdown)] border border-[var(--border-card)] bg-[var(--surface-card)] p-1 shadow-[var(--shadow-dropdown)]"
            >
              {openMenu.options.map((option) => (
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
      ))}
    </dl>
  );
  const ends = (
    <div className="flex gap-4 pb-4">
      <FilmStill className="block w-[176px] shrink-0 rounded-[var(--radius-element)]" />
      <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
        {(
          [
            ["Far end", far],
            ["Near end", near],
          ] as const
        ).map(([end, side]) => (
          <p key={end} className="flex justify-between gap-3 text-[13px]">
            <span className="shrink-0 text-[var(--ink-600)]">{end}</span>
            <span className="truncate text-[var(--ink-900)]">
              {r.names[side]}
            </span>
          </p>
        ))}
        {open ? (
          <button
            type="button"
            className={cn(advButton("outline", "sm"), "w-full")}
          >
            <ArrowUpDown className="size-3.5" strokeWidth={1.6} aria-hidden />
            Switch players
          </button>
        ) : null}
      </div>
    </div>
  );
  const lower = (
    <>
      {r.viewer === "admin" ? (
        <Block title="Event">
          <div
            className={cn(
              "grid gap-x-6 gap-y-4",
              wide ? "grid-cols-[1.6fr_1fr_1fr_1fr]" : "grid-cols-2",
            )}
          >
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
      <VideoBlock r={r} open={open} wide={wide} />
    </>
  );
  if (!wide) {
    return (
      <div className="flex flex-col">
        {bare ? null : ends}
        {groupOf(hands)}
        {groupOf(rules)}
        {lower}
      </div>
    );
  }
  return (
    <div className="flex flex-col">
      <div className="grid grid-cols-2 items-start gap-x-10 pb-3">
        <div className="flex flex-col">
          {ends}
          {groupOf(hands)}
        </div>
        <div className="[&>dl]:border-t-0 [&>dl]:pt-0">{groupOf(rules)}</div>
      </div>
      {lower}
    </div>
  );
}

export function Block({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3 border-t border-[var(--border-card)] py-4 last:pb-0">
      <div className="flex items-center justify-between gap-4">
        <h3 className="text-[13px] font-medium text-[var(--ink-900)]">
          {title}
        </h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** A value on its own, with the arrow only where it can be changed. */
export function Changeable({ value, edit }: { value: string; edit?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-[var(--ink-900)] tabular-nums">
      <span className="truncate">{value}</span>
      {edit ? (
        <ChevronDown
          className="size-3 shrink-0 text-[var(--ink-400)]"
          strokeWidth={1.8}
          aria-hidden
        />
      ) : null}
    </span>
  );
}

export function Stacked({
  label,
  value,
  edit,
}: {
  label: string;
  value: string;
  edit?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-[12px] text-[var(--ink-600)]">{label}</span>
      <Changeable value={value} edit={edit} />
    </div>
  );
}

/** The whole file's length, in seconds, for the bar to be drawn against. */
const FILE_SECONDS = 4680;

/**
 * The analysed stretch drawn on the file it was cut from, with each end's time
 * and score under it: four rows of times said as one picture.
 */
export function VideoBlock({
  r,
  open,
  wide,
}: {
  r: Reading;
  open: boolean;
  wide?: boolean;
}) {
  const start = r.upload.trim?.start ?? 0;
  const end = r.upload.trim?.end ?? FILE_SECONDS;
  const admin = open && r.viewer === "admin";
  const left = Math.max((start / FILE_SECONDS) * 100, 1);
  return (
    <Block
      title="Video"
      aside={
        <Changeable
          value={r.upload.fixedCamera ? "Fixed camera" : "Moving camera"}
          edit={admin}
        />
      }
    >
      <div
        role="img"
        aria-label={`Analysed from ${formatClock(start)} to ${formatClock(end)} of ${formatClock(FILE_SECONDS)}`}
        className="relative h-2 rounded-full bg-[var(--ink-200)]"
      >
        <span
          className="absolute inset-y-0 rounded-full bg-[var(--blue)]"
          style={{
            left: `${left}%`,
            right: `${100 - (end / FILE_SECONDS) * 100}%`,
          }}
        />
      </div>
      <div className="flex justify-between gap-6">
        {(
          [
            ["Starts", start, "At 0–0"],
            ["Ends", end, "At the last point"],
          ] as const
        ).map(([label, at, score]) => (
          <div
            key={label}
            className={cn(
              "flex",
              wide ? "items-baseline gap-4" : "flex-col gap-1 last:items-end",
            )}
          >
            <span className="flex items-baseline gap-2">
              <span className="text-[12px] text-[var(--ink-600)]">{label}</span>
              <Changeable value={formatClock(at)} edit={admin} />
            </span>
            <Changeable value={score} edit={open} />
          </div>
        ))}
      </div>
    </Block>
  );
}

export function UploadPanel({
  r,
  title,
  openMenu,
}: {
  r: Reading;
  title: string;
  openMenu?: OpenMenu;
}) {
  return (
    <aside
      aria-label="Upload details"
      className="fixed inset-y-0 right-0 z-40 flex w-[420px] flex-col border-l border-[var(--border-card)] bg-[var(--surface-card)] shadow-[var(--shadow-dropdown)]"
    >
      <div className="flex items-center gap-2 px-6 pt-5 pb-4">
        <button
          type="button"
          aria-label="Back to the match"
          className="-ml-2 grid size-8 shrink-0 cursor-pointer place-items-center rounded-[var(--radius-button)] text-[var(--ink-600)] hover:bg-[var(--surface-subtle)]"
        >
          <ArrowLeft className="size-4" strokeWidth={1.6} aria-hidden />
        </button>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="text-title">Match details</h2>
          <p className="truncate text-[12px] text-[var(--ink-600)]">{title}</p>
        </div>
        <button
          type="button"
          aria-label="Close"
          className="-mr-1.5 grid size-8 shrink-0 cursor-pointer place-items-center rounded-[var(--radius-button)] text-[var(--ink-600)] hover:bg-[var(--surface-subtle)]"
        >
          <X className="size-4" strokeWidth={1.6} aria-hidden />
        </button>
      </div>
      <div className="px-6">
        <MatchFields r={r} openMenu={openMenu} />
      </div>
    </aside>
  );
}

/** The upload details, open from either board's panel. */
export function OverviewUploadPanel({
  viewer,
}: {
  viewer: "admin" | "labeller";
}) {
  const [r] = useState(() => read("working", viewer));
  const row = {
    ...OPEN_ROW.working,
    player1Name: r.names.p1,
  };
  return viewer === "admin" ? (
    <>
      <AdminPage className="gap-8">
        <ProposedAdminLanes swap={{ [row.jobId]: row }} open={row.jobId} />
      </AdminPage>
      <UploadPanel r={r} title={`${r.names.p1} vs ${r.names.p2}`} />
    </>
  ) : (
    <>
      <ProposedLabeller held={HELD.working} panel />
      <UploadPanel
        r={r}
        title="Your match"
        openMenu={{ label: "Scoring", options: ["Ad", "No-ad"] }}
      />
    </>
  );
}

function Says({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-title-lg">{title}</span>
      <span className="text-[13px] text-[var(--ink-600)]">{children}</span>
    </div>
  );
}

/** Proposed E: no page. A card opens the match beside the board. */
export function OverviewDrawer({ state }: { state: OverviewState }) {
  const [r] = useState(() => read(state, "admin"));
  const published = state === "published";
  const row = {
    ...OPEN_ROW[published ? "published" : "working"],
    player1Name: r.names.p1,
    programName: ROWS.quiet.programName,
  };
  return (
    <>
      <AdminPage className="gap-8">
        <ProposedAdminLanes
          swap={{ [row.jobId]: row }}
          open={row.jobId}
          scrolled={published ? 395 : 0}
        />
      </AdminPage>
      <Panel
        title={`${r.names.p1} vs ${r.names.p2}`}
        about={`${row.programName} · Sep 27, 2026`}
        r={r}
        footer={
          <>
            <button type="button" className={cn(LINK, "mr-auto")}>
              Match report
            </button>
            <button type="button" className={advButton("outline", "sm")}>
              {published ? "Send back" : "Publish"}
            </button>
            <button type="button" className={advButton("primary", "sm")}>
              {published ? "Mark checked" : "Open labelling"}
            </button>
          </>
        }
      >
        {published ? (
          <div className="flex items-center gap-3">
            <PersonAvatar
              initials="MR"
              photoUrl={FACES["maya-rao"]}
              className="size-9"
            />
            <div className="flex flex-col">
              <span className="text-title">Published by Maya Rao</span>
              <span className="text-[13px] text-[var(--ink-600)]">
                6 h ago, 3 h late
              </span>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <span className="text-title-lg">
              {r.fix} to fix, {r.look} worth a look
            </span>
            <span className="text-[13px] text-[var(--ink-600)]">
              {offText(r)}
            </span>
          </div>
        )}
        <GameStrip r={r} />
        {published ? (
          <Facts
            rows={[
              ["Points", r.live.points],
              ["Changed by hand", r.live.changed],
              [
                "Errors",
                `${r.live.forced} forced, ${r.live.unforced} unforced`,
              ],
            ]}
          />
        ) : (
          <>
            <Legend />
            <Facts
              rows={[
                [
                  "Labeller",
                  <span key="who" className="flex items-center gap-2">
                    <PersonAvatar
                      initials="LK"
                      photoUrl={FACES.lena}
                      className="size-6"
                    />
                    Lena Kovac
                  </span>,
                ],
                ["Last worked on", "3 days ago"],
                ["Due", "Overdue by 2 h"],
              ]}
            />
          </>
        )}
      </Panel>
    </>
  );
}

export type LabellerPanel = "working" | "ready" | "sentBack" | "published";

export const HELD: Record<Exclude<LabellerPanel, "published">, MineRow> = {
  working: {
    ...MINE.working,
    flags: { resolved: 19, total: 41 },
    open: { amber: 13, grey: 9 },
  },
  ready: {
    ...MINE.ready,
    flags: { resolved: 41, total: 41 },
    open: { amber: 0, grey: 0 },
  },
  sentBack: { ...MINE.sentBack, open: { amber: 13, grey: 9 } },
};

/** What is left, each kind once; a click opens the first of them. */
function LeftList({ r }: { r: Reading }) {
  return (
    <ul className="-my-1 flex flex-col">
      {leftRows(r).map((row) => (
        <li key={row.tone + row.what}>
          <button
            type="button"
            className="flex h-8 w-full cursor-pointer items-center gap-2.5 text-left text-[13px] text-[var(--ink-900)]"
          >
            <span
              role="img"
              aria-label={row.tone === "fix" ? "To fix" : "Worth a look"}
              className={cn("size-3 shrink-0 rounded-[3px]", TILE[row.tone])}
            />
            <span className="min-w-0 flex-1 truncate">{row.what}</span>
            <span className="text-[var(--ink-600)] tabular-nums">
              {row.count}
            </span>
            <ChevronRight
              className="size-3.5 text-[var(--ink-400)]"
              strokeWidth={1.8}
              aria-hidden
            />
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Proposed E for a labeller: no names, school or date. Labelling still opens
 * straight from the card; this is where leaving it lands.
 */
export function LabellerOverviewDrawer({ state }: { state: LabellerPanel }) {
  const [r] = useState(() =>
    read(state === "sentBack" ? "working" : state, "labeller"),
  );
  const published = state === "published";
  const facts = (
    <Facts
      rows={[
        ["Points", r.live.points],
        ["Changed by hand", r.live.changed],
        ["Errors", `${r.live.forced} forced, ${r.live.unforced} unforced`],
      ]}
    />
  );
  return (
    <>
      <ProposedLabeller
        held={published ? null : HELD[state]}
        panel
        scrolled={published ? 395 : 0}
      />
      <Panel
        title="Your match"
        about={
          published
            ? "0.95 h · Express"
            : `1.05 h · Express · Due in ${state === "sentBack" ? 9 : 2} h`
        }
        r={r}
        footer={
          published ? (
            <button type="button" className={advButton("outline", "sm")}>
              View labelling
            </button>
          ) : (
            <>
              <button type="button" className={advButton("outline", "sm")}>
                {state === "ready"
                  ? "Open labelling"
                  : state === "sentBack"
                    ? "Publish again"
                    : "Publish"}
              </button>
              <button type="button" className={advButton("primary", "sm")}>
                {state === "ready" ? "Publish" : "Continue labelling"}
              </button>
            </>
          )
        }
      >
        {state === "working" ? (
          <Says title={`${r.fix} to fix, ${r.look} worth a look`}>
            {offText(r)}
          </Says>
        ) : state === "ready" ? (
          <Says title="Ready to publish">
            Nothing left to fix, and both sets match the score.
          </Says>
        ) : state === "sentBack" ? (
          <Says title="Sent back 2 h ago">{MINE.sentBack.sentBack?.note}</Says>
        ) : (
          <Says title="Waiting for a check">
            You published it 6 h ago. An admin can still send it back.
          </Says>
        )}
        <GameStrip r={r} />
        {state === "working" || state === "sentBack" ? (
          <LeftList r={r} />
        ) : (
          facts
        )}
      </Panel>
    </>
  );
}

// ── G and H: no drawer ─────────────────────────────────────────────────────

/**
 * What the drawer held that the card does not: which games, and the ways on.
 * The film, the labeller, the due time and the upload are already on the card
 * or on the labelling screen, so they go.
 */
function Opened({ r }: { r: Reading }) {
  if (r.state === "published") {
    return (
      <div className="flex items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-2.5 text-[12px] whitespace-nowrap">
        <span className="text-[var(--ink-600)] tabular-nums">
          {r.live.changed} of {r.live.points} points changed
        </span>
        <span className="relative flex gap-4">
          <button type="button" className={cn(LINK, "text-[12px]")}>
            View labelling
          </button>
          <button type="button" className={cn(LINK, "text-[12px]")}>
            Match report
          </button>
        </span>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <GameStrip r={r} />
      <p className="text-[12px] text-[var(--ink-600)]">{offText(r)}</p>
      <div className="flex items-center gap-2 pt-1">
        <button
          type="button"
          className={cn(LINK, "relative mr-auto text-[12px]")}
        >
          Match report
        </button>
        <button
          type="button"
          className={cn(advButton("outline", "sm"), "relative")}
        >
          Publish
        </button>
        <button
          type="button"
          className={cn(advButton("primary", "sm"), "relative")}
        >
          Open labelling
        </button>
      </div>
    </div>
  );
}

/** Proposed G: the card opens in place. Proposed H: in a small card by it. */
export function OverviewCard({
  state,
  where,
}: {
  state: OverviewState;
  where: "inside" | "beside";
}) {
  const [r] = useState(() => read(state, "admin"));
  const row = {
    ...OPEN_ROW[state === "published" ? "published" : "working"],
    player1Name: r.names.p1,
  };
  return (
    <AdminPage className="gap-8">
      <ProposedAdminLanes
        swap={{ [row.jobId]: row }}
        open={row.jobId}
        {...{ [where]: <Opened r={r} /> }}
      />
    </AdminPage>
  );
}

/** Proposed G for a labeller: the games sit on their card, nothing opens. */
export function LabellerOverviewCard({
  state,
}: {
  state: "working" | "ready" | "sentBack";
}) {
  const [r] = useState(() =>
    read(state === "sentBack" ? "working" : state, "labeller"),
  );
  return <ProposedLabeller held={HELD[state]} games={<GameStrip r={r} />} />;
}

// ── F: straight in ─────────────────────────────────────────────────────────

/** Proposed F: no overview. The match opens on the work, its details in a menu. */
export function OverviewInFullScreen() {
  const [r] = useState(() => read("working", "admin"));
  const facts = uploadFacts(r).filter(([label]) =>
    ["Score", "Scoring", "Format", "Court", "Video starts"].includes(label),
  );
  return (
    <>
      <ConsoleScene state="working" viewer="admin" layout="black" />
      <Into selector={RAIL_HEADER} where="after">
        <div className="relative z-10 h-0">
          <div className="absolute top-2 right-3 flex w-[348px] flex-col rounded-[var(--radius-card)] border border-white/10 bg-[#1C1C1E] shadow-[0_16px_40px_rgb(0_0_0/0.5)]">
            <div className="flex flex-col gap-0.5 px-4 pt-4 pb-3">
              <span className="text-[14px] font-medium text-white">
                {r.names.p1} vs {r.names.p2}
              </span>
              <span className="text-[12px] text-white/60">
                {r.upload.program} · Sep 27, 2026
              </span>
            </div>
            <dl className="flex flex-col border-t border-white/10 px-4 py-2">
              {facts.map(([label, value]) => (
                <div
                  key={label}
                  className="flex h-8 items-center justify-between text-[12px]"
                >
                  <dt className="text-white/60">{label}</dt>
                  <dd className="flex items-center gap-1 text-white tabular-nums">
                    {value}
                    <ChevronDown
                      className="size-3 text-white/50"
                      strokeWidth={1.8}
                      aria-hidden
                    />
                  </dd>
                </div>
              ))}
            </dl>
            <div className="flex flex-col border-t border-white/10 p-2 text-[13px] text-white">
              {["All upload details", "Switch players", "Match report"].map(
                (label) => (
                  <button
                    key={label}
                    type="button"
                    className="flex h-8 cursor-pointer items-center rounded-[6px] px-2 text-left hover:bg-white/10"
                  >
                    {label}
                  </button>
                ),
              )}
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-white/10 px-4 py-3">
              <span className="text-[12px] text-white/60">
                Set 2 doesn’t match the score
              </span>
              <button
                type="button"
                className="h-8 cursor-pointer rounded-[var(--radius-button)] border border-white/20 px-3 text-[12px] font-medium text-white hover:bg-white/10"
              >
                Publish
              </button>
            </div>
          </div>
        </div>
      </Into>
    </>
  );
}
