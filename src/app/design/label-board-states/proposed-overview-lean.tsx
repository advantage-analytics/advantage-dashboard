"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import { AdminPage } from "@/components/admin/admin-page";
import { PersonAvatar } from "@/components/ui/person-avatar";
import { formatPair } from "@/lib/services/labels/set-scores";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";
import { ConsoleScene, Into, RAIL_HEADER } from "./console-scene";
import { FACES } from "./faces";
import { ROWS, type StateRow } from "./fixture";
import { ProposedAdminLanes } from "./proposed-admin";
import {
  CARD,
  Film,
  Header,
  Legend,
  SIDES,
  TILE,
  differing,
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

const LINK =
  "cursor-pointer text-[13px] font-medium text-[var(--blue)] hover:text-[var(--blue-hover)]";

/** The set that misses its score, as one sentence. */
const offText = (r: Reading) =>
  differing(r)
    .map(
      (d) =>
        `Set ${d.set.setNumber} is labelled ${d.labelled}, entered ${d.record}.`,
    )
    .join(" ");

/** A set's games in the order they were played, one small block each. */
function GameStrip({ r, tall }: { r: Reading; tall?: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      {r.sets.map((set) => (
        <div key={set.setNumber} className="flex items-center gap-4">
          <span className="w-9 shrink-0 text-[12px] text-[var(--ink-600)]">
            Set {set.setNumber}
          </span>
          <div className="flex min-w-0 flex-1 gap-1">
            {r.cells
              .filter((c) => c.band.setNumber === set.setNumber)
              .map((c) => (
                <span
                  key={c.band.gameNumber}
                  className={cn(
                    "flex-1 rounded-[4px]",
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

const OPEN_ROW: Record<"working" | "published", StateRow> = {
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
      <aside
        aria-label={`${r.names.p1} vs ${r.names.p2}`}
        className="fixed inset-y-0 right-0 flex w-[420px] flex-col border-l border-[var(--border-card)] bg-[var(--surface-card)] shadow-[var(--shadow-dropdown)]"
      >
        <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-4">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 className="text-title truncate">
              {r.names.p1} vs {r.names.p2}
            </h2>
            <p className="truncate text-[12px] text-[var(--ink-600)]">
              {row.programName} · Sep 27, 2026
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
        <div className="flex items-center justify-between gap-3 border-t border-[var(--border-card)] px-6 py-4">
          <button type="button" className={LINK}>
            Match report
          </button>
          <div className="flex items-center gap-2">
            <button type="button" className={advButton("outline", "sm")}>
              {published ? "Send back" : "Publish"}
            </button>
            <button type="button" className={advButton("primary", "sm")}>
              {published ? "Mark checked" : "Open labelling"}
            </button>
          </div>
        </div>
      </aside>
    </>
  );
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
