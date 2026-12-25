import { expect, test } from "@playwright/test";
import {
  BOARD,
  BOARD_NOW,
  labelMatch,
  UPLOAD,
} from "@/app/design/labels/fixture";
import {
  MATCH_UNREADABLE,
  readLabelMatch,
  type LabelMatchDependencies,
} from "@/lib/data/label-match-server";
import {
  adminLede,
  adminCardWords,
  labellerLede,
  labellerLoads,
  leftText,
  mineWords,
  noWorkText,
  NOTHING_NEEDS_YOU,
} from "@/lib/services/labels/board-words";
import { pointsText } from "@/lib/services/labels/match-summary";

/** What the label boards and the match dialog say, and who may read a match. */

const ago = (hours: number) =>
  new Date(BOARD_NOW - hours * 3_600_000).toISOString();

test.describe("labelMatchSummary", () => {
  test("the set that doesn't add up leads, amber before grey", () => {
    const { summary } = labelMatch({ sessionId: "s" });
    expect(summary.rows[0]).toMatchObject({
      tone: "fix",
      what: "Set 2 doesn’t add up",
      where: "3–6, not 4–6",
    });
    const tones = summary.rows.map((row) => row.tone);
    expect(tones).toEqual([...tones].sort());
    expect(summary.scoreOff).toBe("Set 2 is labelled 3–6, entered 4–6.");
    expect(summary.setsMatched).toBe(0);
    expect(summary.fix).toBeGreaterThan(1);
  });

  test("a clean match has nothing left, and says what publishing puts out", () => {
    const { summary } = labelMatch({ sessionId: "s", clean: true });
    expect(summary).toMatchObject({
      fix: 0,
      look: 0,
      gaps: 0,
      rows: [],
      scoreOff: null,
      setsMatched: 2,
    });
    expect(summary.live.points).toBe(98);
    expect(summary.live.changed).toBe(6);
  });

  test("five point numbers are named, then a count", () => {
    expect(pointsText([7])).toBe("Point 7");
    expect(pointsText([4, 9])).toBe("Points 4, 9");
    expect(pointsText([1, 2, 3, 4, 5, 6, 7])).toBe(
      "Points 1, 2, 3, 4, 5 and 2 more",
    );
  });
});

test.describe("readLabelMatch", () => {
  const READER = { id: "reader" };
  function deps(over: Partial<LabelMatchDependencies> = {}) {
    const read: string[] = [];
    const value: LabelMatchDependencies = {
      requireAdmin: async () => READER,
      requireLabelReader: async () => READER,
      getLabelSession: (async (id: string) => {
        read.push(id);
        return { ok: false, error: "not found" };
      }) as unknown as LabelMatchDependencies["getLabelSession"],
      getLabelUploadInfo: async () => UPLOAD,
      ...over,
    };
    return { read, value };
  }

  test("reads nothing for a caller its gate turns away", async () => {
    const refused = async () => null;
    for (const audience of ["admin", "labeller"] as const) {
      const { read, value } = deps({
        requireAdmin: refused,
        requireLabelReader: refused,
      });
      expect(await readLabelMatch("s", audience, value)).toEqual({
        error: MATCH_UNREADABLE,
      });
      expect(read).toEqual([]);
    }
  });

  test("a labeller is gated on the session itself, never as an admin", async () => {
    const asked: string[] = [];
    const { value } = deps({
      requireAdmin: async () => {
        throw new Error("a labeller's read asked for an admin");
      },
      requireLabelReader: async (id) => {
        asked.push(id);
        return READER;
      },
    });
    expect(await readLabelMatch("s-1", "labeller", value)).toEqual({
      error: MATCH_UNREADABLE,
    });
    expect(asked).toEqual(["s-1"]);
  });

  test("a failed read answers a sentence, never the cause", async () => {
    const { value } = deps({
      getLabelSession: async () => {
        throw new Error("connection to 10.0.0.1 failed");
      },
    });
    expect(await readLabelMatch("s", "admin", value)).toEqual({
      error: MATCH_UNREADABLE,
    });
  });
});

test.describe("the boards' words", () => {
  test("no work counts whole days", () => {
    expect(noWorkText(null, BOARD_NOW)).toBeNull();
    expect(noWorkText(ago(23), BOARD_NOW)).toBeNull();
    expect(noWorkText(ago(25), BOARD_NOW)).toBe("no work in 1 day");
    expect(noWorkText(ago(75), BOARD_NOW)).toBe("no work in 3 days");
  });

  test("what is left, amber apart from grey", () => {
    expect(leftText({ amber: 3, grey: 11 })).toBe("3 to fix · 11 worth a look");
    expect(leftText({ amber: 0, grey: 0 })).toBe("");
    expect(leftText(null)).toBe("");
  });

  test("an admin card leads with its most telling fact", () => {
    const words = [...BOARD.todo, ...BOARD.inProgress].map(
      (row) => adminCardWords(row, BOARD_NOW).state,
    );
    expect(words).toEqual([
      "Not started",
      "Not started",
      "Started, nobody on it",
      "No work in 3 days",
      "Ready to publish",
      "Sent back 2 h ago",
    ]);
  });

  test("the ledes name only what waits", () => {
    expect(adminLede(BOARD, BOARD_NOW)).toBe(
      "2 published matches to check. 1 match is overdue with nobody on it. 1 has had no work in 3 days.",
    );
    const quiet = { todo: [], inProgress: [], toCheck: [], submitted: [] };
    expect(adminLede(quiet, BOARD_NOW)).toBe(NOTHING_NEEDS_YOU);
    expect(labellerLede([{ dueAt: ago(1) }], BOARD_NOW, true)).toBe(
      "1 is overdue. Claim one to start.",
    );
    expect(labellerLede([], BOARD_NOW, true)).toBe("");
  });

  test("the labeller's button says what pressing it does", () => {
    const words = (open: { amber: number; grey: number } | null) =>
      mineWords({ sentBack: null, open, given: true }, BOARD_NOW).button;
    expect(words(null)).toBe("Start labelling");
    expect(words({ amber: 2, grey: 0 })).toBe("Continue labelling");
    expect(words({ amber: 0, grey: 4 })).toBe("Open and publish");
  });

  test("a labeller's load is their open matches", () => {
    const loads = labellerLoads(BOARD, BOARD_NOW);
    expect(loads.get("lena")?.text).toBe("1 match · no work in 3 days");
    expect(loads.get("maya-rao")?.text).toBe("1 match · 1.05 h");
    expect(loads.has("dev")).toBe(false);
  });
});
