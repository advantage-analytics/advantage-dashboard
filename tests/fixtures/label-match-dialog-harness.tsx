import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  BOARD,
  BOARD_NOW,
  LABELLER_BOARDS,
  LABELLERS,
  labelMatch,
} from "@/app/design/labels/fixture";
import {
  completeLabelSessionAction,
  saveLabelMatchFieldsAction,
  saveLabelUploadEditsAction,
  submitLabelSessionAction,
  switchLabelSessionPlayersAction,
  updateLabelSessionFieldsAction,
} from "@/app/admin/labels/actions";
import { readLabelMatch } from "./admin-team-actions-browser-mock";
import { LabelsBoard } from "@/components/admin/labels/labels-board";
import { LabelBoard } from "@/components/label/label-board";
import type { MatchDialogOperations } from "@/components/label/match-dialog";
import { HarnessBoundary } from "./admin-team-harness-boundary";

/**
 * Both label boards and the match dialog in a real browser, on the made-up
 * match of `/design/labels`, with every action swapped for
 * `admin-team-actions-browser-mock.ts`. `?labeller` draws the labeller's.
 */
const labeller = location.search.includes("labeller");

const operations = {
  read: async (sessionId: string) => {
    const result = (await readLabelMatch(sessionId)) as object;
    if ("error" in result) return result;
    return {
      ok: true,
      match: labelMatch({
        sessionId,
        labeller,
        clean: sessionId === "board-s5",
        status:
          sessionId === "board-s8"
            ? "complete"
            : sessionId === "board-s6"
              ? "submitted"
              : "labelling",
      }),
    };
  },
  publish: labeller ? submitLabelSessionAction : completeLabelSessionAction,
  saveFields: updateLabelSessionFieldsAction,
  saveEdits: saveLabelUploadEditsAction,
  saveMatch: labeller ? undefined : saveLabelMatchFieldsAction,
  switchPlayers: switchLabelSessionPlayersAction,
} as unknown as MatchDialogOperations;

/** The board, and `window.__checkedRow(id)` for the read after a check. */
function AdminHarness() {
  const [board, setBoard] = useState(BOARD);
  useEffect(() => {
    const checkedRow = (id: string) =>
      setBoard((now) => ({
        ...now,
        toCheck: now.toCheck.filter((row) => row.sessionId !== id),
      }));
    Object.assign(window, { __checkedRow: checkedRow });
  }, []);
  return (
    <LabelsBoard
      board={board}
      now={BOARD_NOW}
      labellers={LABELLERS}
      operations={operations}
    />
  );
}

createRoot(document.getElementById("root")!).render(
  <HarnessBoundary>
    {labeller ? (
      <LabelBoard
        board={LABELLER_BOARDS.working}
        now={BOARD_NOW}
        canClaim
        operations={operations}
      />
    ) : (
      <AdminHarness />
    )}
  </HarnessBoundary>,
);
document.documentElement.dataset.hydrated = "true";
