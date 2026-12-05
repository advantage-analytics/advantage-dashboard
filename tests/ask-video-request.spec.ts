import { expect, test } from "@playwright/test";

import { parseMatchFilters } from "@/components/dashboard/matches/match-detail/match-filters/model";
import { type AskRow, renderAskAnswer } from "@/lib/services/ask/answer-render";
import type { AskAnswerEvent, AskSourceMatch } from "@/lib/services/ask/events";
import { losingPlaysSubject, losingPlaysVoice } from "@/lib/services/ask/plays";
import { checkAskSql } from "@/lib/services/ask/sql-guard";
import {
  ASK_VIDEO_TOPICS,
  buildVideoAnswer,
  videoRequestOfSql,
  videoRequestSql,
  videoTopicOf,
  withVideoLinks,
} from "@/lib/services/ask/video-request";

/**
 * A video request — "show me my aces on video" — is answered as a row per
 * match that has video, each opening that match's Video tab on those
 * points: never a refusal, and never one playlist the player cannot have.
 */

const SCOPE = "select match_id from ask.matches";
const M1 = "11111111-1111-4111-8111-111111111111";
const M2 = "22222222-2222-4222-8222-222222222222";
const aces = ASK_VIDEO_TOPICS.find((topic) => topic.key === "aces")!;

const ROWS: AskRow[] = [
  {
    section: "total",
    match_id: null,
    played_on: null,
    points: 9,
    matches: 2,
    place: 0,
  },
  {
    section: "match",
    match_id: M1,
    played_on: "2026-10-19",
    points: 6,
    matches: null,
    place: 1,
  },
  {
    section: "match",
    match_id: M2,
    played_on: "2026-09-28",
    points: 3,
    matches: null,
    place: 2,
  },
];

const SOURCES: AskSourceMatch[] = [M1, M2].map((matchId, index) => ({
  matchId,
  opponentName: ["Luca Ferro", "Beau Perez"][index],
  playedOn: ["2026-10-19", "2026-09-28"][index],
  iWon: true,
  scoreText: "6-3 6-4",
  playerName: null,
}));

test("a question is a video request only when it asks to watch one thing the Video tab filters to", () => {
  for (const [question, key] of [
    ["Give me videos of Avery's aces", "aces"],
    ["Can I see all of his double faults in video", "double_faults"],
    ["show me a playlist of my forehand winners", "forehand_winners"],
    ["clips of my break points please", "break_points"],
    ["watch my second serves", "second_serves"],
  ] as const) {
    expect(videoTopicOf(question)?.key, question).toBe(key);
  }
  for (const question of [
    "How many aces did I hit?",
    "Can I see the best plays and a playlist for each",
    "What does the scouting film show about his serve?",
    "show me a video",
    "What should I watch out for on his second serves?",
    "what do I watch for when he hits winners",
    "What are the highlights of my first serves?",
  ]) {
    expect(videoTopicOf(question), question).toBeNull();
  }
});

test("every topic's query passes the guard and is read back as the server's own", () => {
  for (const topic of ASK_VIDEO_TOPICS) {
    for (const subject of ["mine", "opponent"] as const) {
      const sql = videoRequestSql({ topic, subject });
      expect(checkAskSql({ scopeSql: SCOPE, sql }), topic.key).toEqual({
        ok: true,
      });
      expect(videoRequestOfSql(sql)).toEqual({ topic, subject });
    }
  }
  expect(videoRequestSql({ topic: aces, subject: "opponent" })).toContain(
    "s.side = 'opponent'",
  );
  expect(videoRequestSql({ topic: aces, subject: "mine" })).toContain(
    "m.source = 'video'",
  );
  expect(videoRequestOfSql("select 1")).toBeNull();
});

test("the answer is a table with a row per match, every figure a cell", async () => {
  const text =
    buildVideoAnswer(
      ROWS,
      { topic: aces, subject: "mine" },
      losingPlaysVoice("mine", null),
      new Map([
        [M1, "vs Luca Ferro"],
        [M2, "vs Beau Perez"],
      ]),
    ) ?? "";
  const { events } = renderAskAnswer(
    (async function* chunks() {
      yield text;
    })(),
    ROWS,
  );
  const seen: AskAnswerEvent[] = [];
  for await (const event of events) seen.push(event);
  expect(seen.find((event) => event.type === "headline")).toEqual({
    type: "headline",
    text: "Your aces: 9 in the 2 matches here that have video.",
  });
  const visual = seen.find((event) => event.type === "visual");
  expect(visual).toMatchObject({
    visual: {
      kind: "table",
      columns: ["Aces"],
      rows: [
        { cells: ["6"], matchId: M1 },
        { cells: ["3"], matchId: M2 },
      ],
    },
  });
  const labels = (
    visual as { visual: { rows: { label: string }[] } }
  ).visual.rows.map((row) => row.label);
  expect(labels[0]).toContain("vs Luca Ferro");
  expect(labels[1]).toContain("vs Beau Perez");
});

test("no match with video is no answer; video with none of it says none", () => {
  const voice = losingPlaysVoice("mine", null);
  const request = { topic: aces, subject: "mine" } as const;
  expect(
    buildVideoAnswer(
      [{ ...ROWS[0], points: 0, matches: 0 }],
      request,
      voice,
      new Map(),
    ),
  ).toBeNull();
  expect(
    buildVideoAnswer(
      [{ ...ROWS[0], points: 0, matches: 1 }],
      request,
      voice,
      new Map(),
    ),
  ).toBe("Your aces: none in the one match here that has video.");
});

test("each match's link opens its Video tab on the topic's own filter, only where the seats agree", () => {
  const linked = withVideoLinks(
    SOURCES,
    ROWS,
    { topic: aces, subject: "mine" },
    new Set([M1]),
  );
  expect(linked[1].watch).toBeUndefined();
  expect(linked[0].watch?.points).toBe(6);
  const url = new URL(linked[0].watch!.href, "http://x");
  expect(url.pathname).toBe(`/dashboard/matches/${M1}`);
  expect(url.searchParams.get("tab")).toBe("film");
  expect(parseMatchFilters(url.searchParams.get("f"))).toMatchObject({
    server: "you",
    serveResult: ["ace"],
  });
  const theirs = withVideoLinks(
    SOURCES,
    ROWS,
    { topic: aces, subject: "opponent" },
    new Set([M1]),
  );
  expect(
    parseMatchFilters(
      new URL(theirs[0].watch!.href, "http://x").searchParams.get("f"),
    ),
  ).toMatchObject({ server: "opponent", serveResult: ["ace"] });
});

test("every topic's filter survives the Video tab's own URL round trip", () => {
  for (const topic of ASK_VIDEO_TOPICS) {
    const [source] = withVideoLinks(
      SOURCES,
      ROWS,
      { topic, subject: "mine" },
      new Set([M1]),
    );
    const f = new URL(source.watch!.href, "http://x").searchParams.get("f");
    expect(f, topic.key).not.toBeNull();
    expect(parseMatchFilters(f), topic.key).toMatchObject(topic.filters("you"));
  }
});

test("'my opponent's' is the opponent's side, not mine", () => {
  expect(losingPlaysSubject("clips of my opponent's winners", [])).toBe(
    "opponent",
  );
  expect(losingPlaysSubject("clips of my winners against him", [])).toBe(
    "mine",
  );
});
