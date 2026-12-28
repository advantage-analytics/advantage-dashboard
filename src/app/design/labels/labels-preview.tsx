"use client";

import {
  LabelsBoard,
  RequestedReviews,
} from "@/components/admin/labels/labels-board";
import { LabelBoard } from "@/components/label/label-board";
import type { MatchDialogOperations } from "@/components/label/match-dialog";
import {
  BOARD,
  BOARD_NOW,
  FLAGS,
  JOBS,
  LABELLER_BOARDS,
  LABELLERS,
  labelMatch,
  OWNERS,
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
 * `/design/labels`: the admin's Labels
 * board (Requested reviews over the three lanes), then the labeller's board
 * free to claim, working and sent back. The real components on fixed
 * inputs; a point's link has nowhere to go here, and says so in the page's
 * own note rather than doing nothing silently.
 */
export function LabelsDesignPreview() {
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
