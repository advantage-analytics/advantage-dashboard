import { expect, test } from "@playwright/test";

import { relinkToNearest } from "@/lib/services/matches/nearest-relink";

/**
 * A rebuild or a label publish replaces a match's points; playlist items and
 * bookmarks move to the new point nearest their old point's video time.
 */

const oldTimes = new Map<string, number | null>([
  ["old-a", 10],
  ["old-b", 52],
  ["old-untimed", null],
]);

test("each row moves to the new point nearest its old time, other columns kept", () => {
  const rows = [
    { playlist_id: "p1", point_id: "old-a", added_by: "u1" },
    { playlist_id: "p1", point_id: "old-b", added_by: "u2" },
  ];
  const out = relinkToNearest(rows, oldTimes, [
    { id: "new-1", video_time: 8 },
    { id: "new-2", video_time: 30 },
    { id: "new-3", video_time: 55 },
  ]);
  expect(out).toEqual([
    { playlist_id: "p1", point_id: "new-1", added_by: "u1" },
    { playlist_id: "p1", point_id: "new-3", added_by: "u2" },
  ]);
});

test("a row on an untimed or unknown point is dropped", () => {
  const out = relinkToNearest(
    [{ point_id: "old-untimed" }, { point_id: "gone" }],
    oldTimes,
    [{ id: "new-1", video_time: 8 }],
  );
  expect(out).toEqual([]);
});

test("untimed new points are never a target; none timed drops every row", () => {
  expect(
    relinkToNearest([{ point_id: "old-a" }], oldTimes, [
      { id: "untimed", video_time: null },
      { id: "far", video_time: 500 },
    ]),
  ).toEqual([{ point_id: "far" }]);
  expect(
    relinkToNearest([{ point_id: "old-a" }], oldTimes, [
      { id: "untimed", video_time: null },
    ]),
  ).toEqual([]);
});
