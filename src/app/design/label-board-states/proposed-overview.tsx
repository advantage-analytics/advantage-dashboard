"use client";

import { useState, type ReactNode } from "react";
import { ArrowUpDown, Check, ChevronDown, ChevronRight } from "lucide-react";
import { AdminPage } from "@/components/admin/admin-page";
import {
  farSideOf,
  scoreText,
} from "@/components/admin/labels/label-upload-card";
import { PersonAvatar } from "@/components/ui/person-avatar";
import type { LabelUploadInfo } from "@/lib/data/label-overview-server";
import { formatMatchDayMedium } from "@/lib/data/match-day";
import {
  errorStops,
  flagGroups,
  openFlags,
} from "@/lib/services/labels/flag-nav";
import { labelScores, type LabelGameBand } from "@/lib/services/labels/score";
import type { LabelSide } from "@/lib/services/labels/session";
import {
  enteredScore,
  formatPair,
  labelSetScores,
  type LabelSetScore,
} from "@/lib/services/labels/set-scores";
import { withLiveScoreMarks } from "@/lib/services/labels/score-marks";
import { formatClock } from "@/lib/services/labels/upload-edits";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";
import { UPLOAD } from "../labels/fixture";
import { buildSession } from "./console-scene";
import { FACES } from "./faces";
import { FilmStill } from "./film-still";

/**
 * The match overview, proposed. Everything on it is read off the made-up match
 * by the same rules the page uses today (`labelScores`, `openFlags`,
 * `labelSetScores`): the match is drawn as its games, and each game says
 * whether something in it is still open.
 */

export type OverviewState = "working" | "ready" | "published";
type Viewer = "admin" | "labeller";

export const SIDES: LabelSide[] = ["p1", "p2"];
const LABELLER_NAMES = { p1: "Player 1", p2: "Player 2" };

interface GameCell {
  band: LabelGameBand;
  fix: number;
  look: number;
  /** Where the game sits on the video, in seconds. */
  from: number;
  to: number;
}

export function read(state: OverviewState, viewer: Viewer) {
  const { session, marks } = buildSession(state, true);
  const { points } = session;
  const scores = labelScores(points, session.adScoring);
  const { games } = scores;
  // As the console reads them, so both pages count the same flags.
  const flags = openFlags(
    points,
    withLiveScoreMarks(marks, points, session.adScoring, scores, null),
  );
  const gameOf = new Map(points.map((p) => [p.id, p.gameNumber]));
  const cells: GameCell[] = games.map((band) => {
    const mine = flags.filter((f) => gameOf.get(f.pointId) === band.gameNumber);
    const times = points
      .filter((p) => p.gameNumber === band.gameNumber)
      .flatMap((p) => p.shots.map((s) => s.videoTime ?? 0));
    return {
      band,
      fix: mine.filter((f) => !f.data).length,
      look: mine.filter((f) => f.data).length,
      from: Math.min(...times),
      to: Math.max(...times),
    };
  });
  const errors = points.filter((p) => p.ending === "error");
  const names =
    viewer === "labeller"
      ? LABELLER_NAMES
      : { p1: session.player1Name, p2: session.player2Name };
  const upload: LabelUploadInfo =
    state === "working"
      ? UPLOAD
      : { ...UPLOAD, score: session.matchScore, enteredScore: null };
  // The score that doesn't add up is one more thing to fix, as on the boards.
  const entered = enteredScore(null, session.matchScore);
  const sets = labelSetScores(points, games);
  const unbalanced = sets.some((set, i) =>
    entered?.[i]?.some((n, side) => n !== set.games[side]),
  );
  return {
    state,
    viewer,
    names,
    upload,
    cells,
    flags,
    groups: {
      fix: flagGroups(flags.filter((f) => !f.data)),
      look: flagGroups(flags.filter((f) => f.data)),
    },
    fix: flags.filter((f) => !f.data).length + (unbalanced ? 1 : 0),
    look: flags.filter((f) => f.data).length,
    sets,
    entered,
    errorsLeft: errorStops(points).length,
    live: {
      points: points.length,
      shots: points.reduce((n, p) => n + p.shots.length, 0),
      changed: points.filter((p) => p.status === "edited").length,
      forced: errors.filter((p) => p.errorKind === "forced").length,
      unforced: errors.filter((p) => p.errorKind === "unforced").length,
    },
  };
}
export type Reading = ReturnType<typeof read>;

/** The sets whose labelled games differ from the score entered at upload. */
export const differing = (r: Reading) =>
  r.sets.flatMap((set, i) => {
    const want = r.entered?.[i];
    if (!want) return [];
    const record = formatPair([want[0] ?? 0, want[1] ?? 0]);
    const labelled = formatPair(set.games);
    return record === labelled ? [] : [{ set, record, labelled }];
  });

// ── Header ─────────────────────────────────────────────────────────────────

export const Header = ({
  r,
  bare,
  actions = !bare,
}: {
  r: Reading;
  /** Nothing to edit in the header, and no buttons unless `actions`. */
  bare?: boolean;
  actions?: boolean;
}) => {
  const { names, upload, viewer, state } = r;
  const about =
    viewer === "labeller"
      ? [upload.courtType, "Best of 3"]
      : [
          upload.program,
          `${upload.event}, ${upload.round}`,
          formatMatchDayMedium(upload.playedAt ?? ""),
        ];
  return (
    <header className="flex items-end justify-between gap-8">
      <div className="flex min-w-0 flex-col gap-1.5">
        <h1 className="text-display truncate">
          {names.p1} vs {names.p2}
        </h1>
        <p className="text-body flex min-w-0 items-center gap-1">
          <span className="truncate">{about.join(" · ")}</span>
          {viewer === "admin" && state !== "published" && !bare ? (
            <ChevronDown
              className="size-3 shrink-0 text-[var(--ink-400)]"
              strokeWidth={1.8}
              aria-hidden
            />
          ) : null}
        </p>
      </div>
      <div
        className={cn("flex shrink-0 items-center gap-3", !actions && "hidden")}
      >
        <button
          type="button"
          className="mr-2 text-[13px] font-medium text-[var(--blue)]"
        >
          {viewer === "labeller" ? "Back to my matches" : "Match report"}
        </button>
        {state === "published" ? (
          <>
            <button type="button" className={advButton("outline", "sm")}>
              Open full screen
            </button>
            {viewer === "admin" ? (
              <button type="button" className={advButton("outline", "sm")}>
                Reopen
              </button>
            ) : null}
          </>
        ) : (
          <>
            <button type="button" className={advButton("outline", "sm")}>
              {state === "ready" ? "Open labelling" : "Publish"}
            </button>
            <button type="button" className={advButton("primary", "sm")}>
              {state === "ready" ? "Publish" : "Open labelling"}
            </button>
          </>
        )}
      </div>
    </header>
  );
};

export const CARD =
  "min-w-0 overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] shadow-[var(--shadow-card)]";

// ── The verdict ────────────────────────────────────────────────────────────

/** Where the match stands, said once and large. */
export function Verdict({ r }: { r: Reading }) {
  const off = differing(r);
  const inGames = r.cells.filter((c) => c.fix > 0).length;
  if (r.state === "published") {
    return (
      <div className="flex items-center gap-3.5">
        <PersonAvatar
          initials="MR"
          photoUrl={r.viewer === "admin" ? FACES["maya-rao"] : null}
          className="size-10"
        />
        <div className="flex flex-col gap-0.5">
          <h2 className="text-title-lg">Published</h2>
          <p className="text-body">
            {r.viewer === "admin" ? "Maya Rao" : "You"} · 6 h ago
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <h2 className="text-title-lg">
        {r.state === "ready"
          ? "Ready to publish"
          : `${r.fix} to fix, ${r.look} worth a look`}
      </h2>
      <p className="text-body">
        {r.state === "ready"
          ? "Every flag is answered, and both sets match the score."
          : `In ${inGames} of ${r.cells.length} games.${off
              .map(
                (d) =>
                  ` Set ${d.set.setNumber} doesn’t match the score entered.`,
              )
              .join("")}`}
      </p>
    </div>
  );
}

// ── The match, game by game ────────────────────────────────────────────────

export const TILE = {
  fix: "bg-[var(--warning-border)] text-[var(--warning-text)] hover:brightness-95",
  look: "bg-[var(--surface-card)] text-[var(--ink-700)] shadow-[inset_0_0_0_1.5px_var(--ink-300)] hover:bg-[var(--surface-subtle)]",
  clear:
    "bg-[color-mix(in_oklab,var(--blue)_24%,white)] hover:bg-[color-mix(in_oklab,var(--blue)_34%,white)]",
};
export const toneOf = (c: GameCell) =>
  c.fix > 0 ? "fix" : c.look > 0 ? "look" : "clear";

/** One set: a row for each player, a column for each game, its winner's filled. */
function SetGrid({
  r,
  set,
  entered,
}: {
  r: Reading;
  set: LabelSetScore;
  entered: readonly number[] | undefined;
}) {
  const cells = r.cells.filter((c) => c.band.setNumber === set.setNumber);
  // Both sets share the widest one's columns, so the games line up.
  const columns = Math.max(...r.cells.map((c) => c.band.gameInSet));
  const off =
    entered && entered.some((n, i) => n !== set.games[i]) ? entered : null;
  return (
    <section
      aria-label={`Set ${set.setNumber}`}
      className="grid grid-cols-[116px_minmax(0,1fr)_28px] items-center gap-x-4 gap-y-1"
    >
      <h3 className="text-[12px] font-medium text-[var(--ink-900)]">
        Set {set.setNumber}
      </h3>
      <div className="col-span-2 flex h-5 items-center justify-end text-[12px] text-[var(--ink-600)] tabular-nums">
        {off ? (
          <button
            type="button"
            className="flex items-center gap-0.5 font-medium text-[var(--warning-text)]"
          >
            {`Labelled ${formatPair(set.games)}, entered ${off[0]}–${off[1]}`}
            <ChevronRight className="size-3.5" strokeWidth={1.8} aria-hidden />
          </button>
        ) : (
          "Matches the score"
        )}
      </div>
      {SIDES.map((side, s) => {
        const won = set.games[s] > set.games[1 - s];
        return (
          <div key={side} className="contents">
            <span
              className={cn(
                "truncate text-[13px]",
                won ? "text-[var(--ink-900)]" : "text-[var(--ink-600)]",
              )}
            >
              {r.names[side]}
            </span>
            <div
              className="grid gap-1"
              style={{
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              }}
            >
              {cells.map((c) => {
                const count = c.fix || c.look;
                return c.band.winner === side ? (
                  <button
                    key={c.band.gameNumber}
                    type="button"
                    aria-label={`Game ${c.band.gameInSet}, ${r.names[side]}${c.fix ? `, ${c.fix} to fix` : ""}${c.look ? `, ${c.look} worth a look` : ""}`}
                    className={cn(
                      "grid h-9 cursor-pointer place-items-center rounded-[6px] text-[13px] font-medium tabular-nums transition-colors",
                      TILE[toneOf(c)],
                    )}
                  >
                    {count > 0 ? count : null}
                  </button>
                ) : (
                  <span
                    key={c.band.gameNumber}
                    aria-hidden
                    className="h-9 rounded-[6px] bg-[var(--surface-muted)]"
                  />
                );
              })}
            </div>
            <span
              className={cn(
                "text-right text-[24px] leading-9 font-light tabular-nums",
                won ? "text-[var(--ink-900)]" : "text-[var(--ink-500)]",
              )}
            >
              {set.games[s]}
            </span>
          </div>
        );
      })}
    </section>
  );
}

export function Legend() {
  return (
    <ul className="flex items-center gap-5 text-[12px] text-[var(--ink-600)]">
      {(
        [
          ["clear", "Nothing open"],
          ["fix", "To fix"],
          ["look", "Worth a look"],
        ] as const
      ).map(([tone, label]) => (
        <li key={tone} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={cn("size-3 rounded-[3px]", TILE[tone])}
          />
          {label}
        </li>
      ))}
    </ul>
  );
}

const MatchGames = ({ r }: { r: Reading }) => (
  <section className={cn(CARD, "flex flex-col gap-7 p-6")}>
    <Verdict r={r} />
    {r.sets.map((set, i) => (
      <SetGrid key={set.setNumber} r={r} set={set} entered={r.entered?.[i]} />
    ))}
    {r.state === "working" ? <Legend /> : null}
  </section>
);

// ── What is left, or what goes out ─────────────────────────────────────────

const LINE =
  "flex min-h-11 w-full items-center gap-3 border-t border-[var(--border-card)] text-left text-[13px] first:border-t-0";

/** Everything still open, the amber first, each with where it is. */
export function leftRows(r: Reading) {
  const off = differing(r);
  const rows: {
    tone: "fix" | "look";
    what: string;
    where: string;
    count: number;
  }[] = [
    ...off.map((d) => ({
      tone: "fix" as const,
      what: `Set ${d.set.setNumber} doesn’t add up`,
      where: `${d.labelled}, not ${d.record}`,
      count: 1,
    })),
    ...(["fix", "look"] as const).flatMap((tone) =>
      r.groups[tone].map((g) => {
        const at = g.rows[0].points.map((p) => p.pointNumber);
        return {
          tone,
          what: g.name,
          where: `${at.length === 1 ? "Point" : "Points"} ${at.slice(0, 5).join(", ")}${at.length > 5 ? ` and ${at.length - 5} more` : ""}`,
          count: at.length,
        };
      }),
    ),
  ];
  return rows;
}

function LeftToDo({ r }: { r: Reading }) {
  const rows = leftRows(r);
  return (
    <section className={cn(CARD, "flex flex-col gap-2 px-6 pt-5 pb-3")}>
      <h2 className="text-title">Left to do</h2>
      <ul className="flex flex-col">
        {rows.map((row) => (
          <li
            key={row.what + row.tone}
            className="border-t border-[var(--border-card)] first:border-t-0"
          >
            <button
              type="button"
              className="group flex min-h-11 w-full cursor-pointer items-center gap-3 text-left text-[13px]"
            >
              <span
                role="img"
                aria-label={row.tone === "fix" ? "To fix" : "Worth a look"}
                className={cn("size-3 shrink-0 rounded-[3px]", TILE[row.tone])}
              />
              <span className="min-w-0 flex-1 truncate text-[var(--ink-900)]">
                {row.what}
              </span>
              <span className="shrink-0 text-[var(--ink-600)] tabular-nums">
                {row.where}
              </span>
              <ChevronRight
                className="size-3.5 shrink-0 text-[var(--ink-400)] group-hover:text-[var(--ink-900)]"
                strokeWidth={1.8}
                aria-hidden
              />
            </button>
          </li>
        ))}
        <li className={cn(LINE, "text-[var(--ink-600)]")}>
          <span aria-hidden className="size-3 shrink-0" />
          {r.errorsLeft} errors to mark forced or unforced, once the rest is
          done
        </li>
      </ul>
    </section>
  );
}

function GoesOut({ r }: { r: Reading }) {
  const { live, state } = r;
  const facts: [string, string][] = [
    ["Points", String(live.points)],
    ["Shots", String(live.shots)],
    ["Points changed by hand", String(live.changed)],
    ["Errors", `${live.forced} forced, ${live.unforced} unforced`],
  ];
  return (
    <section className={cn(CARD, "flex flex-col gap-2 px-6 pt-5 pb-3")}>
      <h2 className="text-title">
        {state === "ready" ? "What gets published" : "What was published"}
      </h2>
      <dl className="flex flex-col">
        {facts.map(([label, value]) => (
          <div key={label} className={LINE}>
            <dt className="flex-1 text-[var(--ink-600)]">{label}</dt>
            <dd className="text-[var(--ink-900)] tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const Work = ({ r }: { r: Reading }) =>
  r.state === "working" ? <LeftToDo r={r} /> : <GoesOut r={r} />;

// ── The upload ─────────────────────────────────────────────────────────────

const HANDS = { right: "Right", left: "Left" } as const;

/** The first frame, each player named at the end they start from. */
export function Film({ r, tall }: { r: Reading; tall?: boolean }) {
  const far = farSideOf(r.upload) ?? "p2";
  const near: LabelSide = far === "p1" ? "p2" : "p1";
  const tag =
    "absolute left-3 rounded-full bg-black/70 px-2.5 py-1 text-[12px] font-medium whitespace-nowrap text-white";
  return (
    <div className="relative">
      <FilmStill className={cn("block w-full", tall ? "h-full" : "")} />
      <span className={cn(tag, "top-3")}>Far: {r.names[far]}</span>
      <span className={cn(tag, "bottom-3")}>Near: {r.names[near]}</span>
    </div>
  );
}

export function uploadFacts(r: Reading): [string, string, boolean?][] {
  const u = r.upload;
  const edit = r.state !== "published";
  const admin = edit && r.viewer === "admin";
  const hand = (side: LabelSide) => {
    const player = side === "p1" ? u.player1 : u.player2;
    const back =
      player.backhand === null ? "backhand not entered" : player.backhand;
    const h = side === "p1" ? u.player1.hand : u.player2.hand;
    return h === "left" || h === "right"
      ? `${HANDS[h]}, ${back}`
      : "Not entered";
  };
  return [
    [r.names.p1, hand("p1"), edit],
    [r.names.p2, hand("p2"), edit],
    ["Score", scoreText(u.score) ?? "Not entered", admin],
    ["Scoring", u.adScoring ? "Ad" : "No-ad", edit],
    ["Let serves", "Play on", edit],
    ["Video starts", "At 0–0", edit],
    ["Video ends", "At the last point", edit],
    ["Format", "Best of 3", admin],
    ["Court", u.courtType ?? "Not entered", admin],
    ["Camera", u.fixedCamera ? "Fixed" : "Moving", admin],
    [
      "Analysed",
      `${formatClock(u.trim?.start ?? 0)} to ${formatClock(u.trim?.end ?? 0)}`,
      admin,
    ],
  ];
}

function Fact({
  fact: [label, value, edit],
}: {
  fact: [string, string, boolean?];
}) {
  return (
    <div className="flex h-8 items-center justify-between gap-4 text-[13px]">
      <dt className="shrink-0 text-[var(--ink-600)]">{label}</dt>
      <dd className="flex min-w-0 items-center gap-1 text-[var(--ink-900)] tabular-nums">
        <span className="truncate">{value}</span>
        {edit ? (
          <ChevronDown
            className="size-3 shrink-0 text-[var(--ink-400)]"
            strokeWidth={1.8}
            aria-hidden
          />
        ) : null}
      </dd>
    </div>
  );
}

const SwitchPlayers = () => (
  <button
    type="button"
    className="flex cursor-pointer items-center gap-1.5 text-[12px] font-medium text-[var(--ink-700)] hover:text-[var(--ink-900)]"
  >
    <ArrowUpDown className="size-3.5" strokeWidth={1.6} aria-hidden />
    Switch players
  </button>
);

function UploadRail({ r }: { r: Reading }) {
  return (
    <aside className={CARD}>
      <Film r={r} />
      <div className="flex flex-col gap-2 px-5 pt-4 pb-4">
        <div className="flex items-center justify-between">
          <h2 className="text-title">From the upload</h2>
          {r.state === "published" ? null : <SwitchPlayers />}
        </div>
        <dl className="flex flex-col">
          {uploadFacts(r).map((fact) => (
            <Fact key={fact[0]} fact={fact} />
          ))}
        </dl>
      </div>
    </aside>
  );
}

/** Proposed A: the match as its games, the work under it, the upload beside. */
export function ProposedOverview({
  state,
  viewer = "admin",
}: {
  state: OverviewState;
  viewer?: Viewer;
}) {
  const [r] = useState(() => read(state, viewer));
  return (
    <AdminPage className="gap-7">
      <Header r={r} />
      <div className="grid grid-cols-[minmax(0,1fr)_360px] items-start gap-5">
        <div className="flex min-w-0 flex-col gap-5">
          <MatchGames r={r} />
          <Work r={r} />
        </div>
        <UploadRail r={r} />
      </div>
    </AdminPage>
  );
}

// ── B: the film first ──────────────────────────────────────────────────────

/** The video from end to end, a block for each game, as long as it lasted. */
function Timeline({ r }: { r: Reading }) {
  const start = r.cells[0].from;
  const end = r.cells[r.cells.length - 1].to;
  const at = (t: number) => `${((t - start) / (end - start)) * 100}%`;
  return (
    <div className="flex flex-col gap-2 px-6 pt-5 pb-5">
      <div className="relative h-10">
        {r.cells.map((c) => (
          <button
            key={c.band.gameNumber}
            type="button"
            aria-label={`Set ${c.band.setNumber}, game ${c.band.gameInSet}`}
            style={{
              left: at(c.from),
              width: `calc(${((c.to - c.from) / (end - start)) * 100}%)`,
            }}
            className={cn(
              "absolute inset-y-0 grid cursor-pointer place-items-center rounded-[6px] text-[13px] font-medium tabular-nums",
              TILE[toneOf(c)],
            )}
          >
            {c.fix || c.look || null}
          </button>
        ))}
      </div>
      <div className="relative h-5 text-[12px] text-[var(--ink-600)] tabular-nums">
        {r.sets.map((set) => {
          const first = r.cells.find((c) => c.band.setNumber === set.setNumber);
          return first ? (
            <span
              key={set.setNumber}
              className="absolute whitespace-nowrap"
              style={{ left: at(first.from) }}
            >
              Set {set.setNumber} · {formatPair(set.games)}
            </span>
          ) : null;
        })}
      </div>
    </div>
  );
}

function Panel({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-4 py-6 pr-6">{children}</div>
  );
}

/** Proposed B: the film and the match as a timeline across it. */
export function ProposedOverviewFilm({ state }: { state: OverviewState }) {
  const [r] = useState(() => read(state, "admin"));
  const facts = uploadFacts(r);
  const third = Math.ceil(facts.length / 3);
  return (
    <AdminPage className="gap-7">
      <Header r={r} />
      <section className={CARD}>
        <div className="grid grid-cols-[600px_minmax(0,1fr)] gap-7">
          <Film r={r} />
          <Panel>
            <Verdict r={r} />
            {state === "working" ? (
              <ul className="flex flex-col">
                {leftRows(r).map((row) => (
                  <li key={row.tone + row.what} className={LINE}>
                    <span
                      aria-hidden
                      className={cn(
                        "size-3 shrink-0 rounded-[3px]",
                        TILE[row.tone],
                      )}
                    />
                    <span className="flex-1 truncate text-[var(--ink-900)]">
                      {row.what}
                    </span>
                    <span className="text-[var(--ink-600)] tabular-nums">
                      {row.count}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="flex items-center gap-2 text-[13px] text-[var(--ink-700)]">
                <Check
                  className="size-4 text-[var(--success)]"
                  strokeWidth={2}
                  aria-hidden
                />
                {r.live.points} points, {r.live.shots} shots
              </p>
            )}
          </Panel>
        </div>
        <Timeline r={r} />
      </section>
      <section className={cn(CARD, "flex flex-col gap-2 px-6 pt-5 pb-4")}>
        <div className="flex items-center justify-between">
          <h2 className="text-title">From the upload</h2>
          <SwitchPlayers />
        </div>
        <dl className="grid grid-cols-3 gap-x-12">
          {[0, 1, 2].map((col) => (
            <div key={col}>
              {facts.slice(col * third, (col + 1) * third).map((fact) => (
                <Fact key={fact[0]} fact={fact} />
              ))}
            </div>
          ))}
        </dl>
      </section>
    </AdminPage>
  );
}
