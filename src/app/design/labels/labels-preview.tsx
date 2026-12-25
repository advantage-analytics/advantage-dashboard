"use client";

import { useMemo, useState } from "react";
import { LabelDashboard } from "@/components/admin/labels/label-dashboard";
import {
  LabelsBoard,
  RequestedReviews,
} from "@/components/admin/labels/labels-board";
import { LabelBoard } from "@/components/label/label-board";
import type { MatchDialogOperations } from "@/components/label/match-dialog";
import { labelScores } from "@/lib/services/labels/score";
import { completeWarnings } from "@/lib/services/labels/session-status";
import {
  BOARD,
  BOARD_NOW,
  fixtureMatch,
  FLAGS,
  JOBS,
  LABELLER_BOARDS,
  LABELLERS,
  labelMatch,
  MATCH_SCORE,
  NAMES,
  OWNERS,
  UPLOAD,
} from "./fixture";

const done = async () => ({ ok: true as const });

/** The dialog's reads and writes on the made-up match. A write saves nothing. */
const OPERATIONS = (labeller: boolean): MatchDialogOperations => ({
  read: async (sessionId) => ({
    ok: true,
    match: labelMatch({
      sessionId,
      labeller,
      status: ["board-s8", "board-s9"].includes(sessionId)
        ? "complete"
        : sessionId === "board-s6"
          ? "submitted"
          : "labelling",
      clean: sessionId === "board-s5",
    }),
  }),
  publish: done,
  saveFields: done,
  saveEdits: done,
  saveMatch: labeller ? undefined : done,
  switchPlayers: done,
});
const ADMIN_OPERATIONS = OPERATIONS(false);
const LABELLER_OPERATIONS = OPERATIONS(true);

/**
 * `/design/labels`: a match's overview on a made-up match, the admin's Labels
 * board (Requested reviews over the three lanes), then the labeller's board
 * free to claim, working and sent back. The real components on fixed
 * inputs; a point's link has nowhere to go here, and says so in the page's
 * own note rather than doing nothing silently.
 */
export function LabelsDesignPreview() {
  const { points, marks } = useMemo(() => fixtureMatch(), []);
  const [adScoring, setAdScoring] = useState(false);
  const games = useMemo(
    () => labelScores(points, adScoring).games,
    [points, adScoring],
  );
  const warnings = useMemo(
    () =>
      completeWarnings({
        points,
        adScoring,
        marks,
        finalScore: null,
        videoEndsEarly: null,
        matchScore: MATCH_SCORE,
        games,
        names: NAMES,
      }),
    [points, adScoring, marks, games],
  );

  return (
    <main className="mx-auto flex max-w-[1320px] flex-col gap-16 px-14 pt-10 pb-24">
      <header className="flex flex-col gap-2">
        <h1 className="text-display">Labels</h1>
        <p className="max-w-[72ch] text-[13px] leading-[1.6] text-[var(--ink-600)]">
          The real components on a made-up match. Nothing here is read from the
          database, and the point links and labelling buttons go nowhere:
          outside this page they open full screen on that point.
        </p>
      </header>

      <section aria-labelledby="overview" className="flex flex-col gap-12">
        <div className="flex flex-col gap-1">
          <h2 id="overview" className="text-title-lg">
            A match’s overview
          </h2>
          <p className="text-[13px] text-[var(--ink-600)]">
            {NAMES.p1} vs {NAMES.p2}, as the admin reads it. One centred column:
            the flags left, the publish checklist, and what was entered at
            upload.
          </p>
        </div>
        {/* The dashboard bleeds 56px into the admin page's right gutter;
            this takes the same gutter so it does not overflow here. */}
        <div className="overflow-hidden pr-14">
          <LabelDashboard
            points={points}
            marks={marks}
            games={games}
            adScoring={adScoring}
            onSessionFields={(patch) => {
              if (patch.ad_scoring !== undefined)
                setAdScoring(patch.ad_scoring);
            }}
            onSwitchPlayers={async () => ({ ok: true })}
            onSaveEdits={async () => ({ ok: true })}
            onSaveMatch={async () => ({ ok: true })}
            names={NAMES}
            finalScore={null}
            matchScore={MATCH_SCORE}
            videoEndsEarly={null}
            warnings={warnings}
            complete={false}
            upload={UPLOAD}
            onOpen={() => {}}
            onMarkErrors={() => {}}
          />
        </div>
      </section>

      <section aria-labelledby="list" className="flex flex-col gap-6">
        <div className="flex flex-col gap-1 border-t border-[var(--border-card)] pt-5">
          <h2 id="list" className="text-title-lg">
            The Labels board
          </h2>
          <p className="max-w-[72ch] text-[13px] leading-[1.6] text-[var(--ink-600)]">
            Requested reviews, then the queue in three lanes: To do, In
            progress, Submitted. A card opens the made-up match; assigning or
            checking one here only shows its error.
          </p>
        </div>
        <RequestedReviews
          rows={JOBS.slice(0, 2)}
          owners={OWNERS}
          flagCounts={FLAGS}
        />
        <LabelsBoard
          board={BOARD}
          now={BOARD_NOW}
          labellers={LABELLERS}
          operations={ADMIN_OPERATIONS}
        />
      </section>

      {(
        [
          ["free", "The labeller’s board, free to claim"],
          ["working", "The labeller’s board, with a match"],
          ["sentBack", "The labeller’s board, sent back"],
        ] as const
      ).map(([state, title]) => (
        <section
          key={state}
          aria-label={title}
          data-labeller-board={state}
          className="flex flex-col gap-6"
        >
          <h2 className="text-title-lg border-t border-[var(--border-card)] pt-5">
            {title}
          </h2>
          <LabelBoard
            board={LABELLER_BOARDS[state]}
            now={BOARD_NOW}
            canClaim
            operations={LABELLER_OPERATIONS}
          />
        </section>
      ))}
    </main>
  );
}
