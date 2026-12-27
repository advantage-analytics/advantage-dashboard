import { expect, test } from "@playwright/test";
import { applyWholeReset, pointResetScope } from "@/lib/services/labels/reset";
import {
  settleKeptFields,
  type LabelSessionFields,
} from "@/lib/services/labels/session-fields";
import { heldAnswer } from "@/lib/services/labels/undo-diff";
import { labelSessionFixture } from "./fixtures/label-session";

/** The rows once a request of kept edits is answered, and a reset drawn here. */

const fixture = () => labelSessionFixture().points;

test("a point not changed since gives way to the server's", () => {
  const asked = fixture();
  const stored = { ...asked[0], note: "from the server" };
  const rows = heldAnswer(asked, [stored], false)(asked);
  expect(rows[0]).toBe(stored);
  expect(rows.slice(1)).toEqual(asked.slice(1));
});

test("a point changed since keeps what it shows", () => {
  const asked = fixture();
  const newer = { ...asked[0], note: "typed since" };
  const rows = [newer, ...asked.slice(1)];
  const stored = { ...asked[0], note: "from the server" };
  expect(heldAnswer(asked, [stored], false)(rows)).toBe(rows);
});

test("every row back: a point that was refused goes, one added since stays", () => {
  const stored = fixture();
  const refused = { ...stored[1], id: "refused", pointIndex: 9 };
  const asked = [...stored, refused];
  const since = { ...stored[1], id: "since", pointIndex: 10 };
  const ids = heldAnswer(
    asked,
    stored,
    true,
  )([...asked, since]).map((point) => point.id);
  expect(ids).toEqual([...stored.map((point) => point.id), "since"]);
});

test("a whole reset leaves nothing to reset, and takes the check off", () => {
  const point = { ...fixture()[0], checkedAt: "2026-12-27T00:00:00Z" };
  const reset = applyWholeReset(point, false);
  expect(pointResetScope(reset, false)).toBeNull();
  expect(reset.winner).toBe(point.seed!.winner);
  expect(reset.ending).toBe(point.seed!.ending);
  expect(reset.checkedAt).toBeNull();
  // The labeller's own stroke is gone, the one they deleted is back.
  const status = (id: string) =>
    reset.shots.find((shot) => shot.id === id)!.status;
  expect(status("s-added")).toBe("deleted");
  expect(status("s-phantom")).toBe("kept");
});

test("a split half keeps its own fields", () => {
  const point = fixture()[0];
  expect(applyWholeReset(point, true).winner).toBe(point.winner);
});

test("a refused change to the score goes back to what was saved", () => {
  const saved = {
    finalScore: [[6, 4]],
    videoEndsEarly: null,
    startScore: null,
    adScoring: true,
  } as LabelSessionFields;
  const early = { video_ends_early: true };
  const settled = settleKeptFields(
    saved,
    [early, { final_score: null }, { ad_scoring: false }],
    [true, false],
  );
  // The one before it was saved, and the one after it is still kept.
  expect(settled.saved).toEqual({ ...saved, videoEndsEarly: true });
  expect(settled.kept).toEqual([{ ad_scoring: false }]);
  expect(settled.show).toEqual({ ...settled.saved, adScoring: false });
  expect(settleKeptFields(saved, [early], [true]).show).toBeNull();
});
