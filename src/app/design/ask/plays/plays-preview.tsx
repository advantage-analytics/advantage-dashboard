"use client";

import type { ReactNode } from "react";
import { AskAnswer } from "@/components/dashboard/ask/ask-answer";
import { AskPrompt } from "@/components/dashboard/ask/ask-prompt";
import type { AskAnswerState } from "@/components/dashboard/ask/use-ask-stream";
import type { AskSourceMatch } from "@/lib/services/ask/events";

const SEASON: AskSourceMatch[] = [
  {
    matchId: "m-1",
    opponentName: "Beau Perez",
    playedOn: "2026-09-28",
    iWon: true,
    scoreText: "6-3 6-4",
    playerName: null,
  },
  {
    matchId: "m-2",
    opponentName: "Theo Marsh",
    playedOn: "2026-10-05",
    iWon: false,
    scoreText: "4-6 6-7",
    playerName: null,
  },
  {
    matchId: "m-3",
    opponentName: "Luca Ferro",
    playedOn: "2026-10-19",
    iWon: true,
    scoreText: "7-5 6-2",
    playerName: null,
  },
];

const BASE = {
  status: "done",
  stage: null,
  figures: [],
  error: null,
  noAdvice: false,
  answerId: null,
  feedback: null,
} satisfies Partial<AskAnswerState>;

/** Built: `buildBothPlaysAnswer()` over three matches. */
const BOTH: AskAnswerState = {
  ...BASE,
  headline:
    "Your forehand crosscourt won the most points (64) and the backhand crosscourt lost the most (41).",
  visual: {
    kind: "table",
    caption:
      "Your plays, by stroke and direction: points won with each, and points lost on it.",
    columns: ["Points won", "Points lost", "Net"],
    rows: [
      { label: "Forehand crosscourt", cells: ["64", "38", "26"] },
      { label: "Backhand crosscourt", cells: ["39", "41", "-2"] },
      { label: "Forehand down the line", cells: ["36", "27", "9"] },
      { label: "Backhand down the line", cells: ["25", "24", "1"] },
      { label: "First serve out wide", cells: ["19", "0", "19"] },
      { label: "First serve to the T", cells: ["17", "1", "16"] },
    ],
  },
  body: [
    "A play's points won are its winners and the errors it drew; its points lost are your own misses with it that ended the point. A ball hit past you for a winner is no play of yours, so the two columns do not add up to every point: you won 271 and lost 238.",
    "Counted from the shots of 3 matches.",
  ].join("\n\n"),
  sources: SEASON,
};

/** Built: `buildVideoAnswer()` over three matches with video. */
const VIDEO: AskAnswerState = {
  ...BASE,
  headline: "Your aces: 14 in the 3 matches here that have video.",
  visual: {
    kind: "table",
    caption: "Your aces by match. Each match opens its video on those points.",
    columns: ["Aces"],
    rows: [
      { label: "Sep 28, 2026 · vs Beau Perez", cells: ["6"], matchId: "m-1" },
      { label: "Oct 5, 2026 · vs Theo Marsh", cells: ["3"], matchId: "m-2" },
      { label: "Oct 19, 2026 · vs Luca Ferro", cells: ["5"], matchId: "m-3" },
    ],
  },
  body: "Video plays one match at a time, so there is one link per match rather than a single playlist. The count is the match's statistic; the video opens on the Video tab's own filter for it.",
  sources: SEASON.map((match, index) => ({
    ...match,
    watch: {
      href: `/dashboard/matches/${match.matchId}?tab=film`,
      points: [6, 3, 5][index],
    },
  })),
};

export function AskPlaysPreview() {
  return (
    <div className="flex min-h-screen flex-col bg-[var(--surface-page)] selection:bg-[var(--blue-soft)]">
      <header className="flex flex-col gap-1 border-b border-[var(--border-hairline)] bg-[var(--surface-card)] px-6 py-4">
        <h1 className="text-title">Ask · plays and video</h1>
        <p className="text-body-sm max-w-[75ch]">
          The shipped answer component on fixed numbers. Both use the table
          block that already exists; neither adds a new part to the answer.
        </p>
      </header>
      <main className="flex flex-col gap-6 p-6">
        <Section
          name="1 · Winning and losing plays together — built"
          note="“What are my winning and losing plays?”, “best and worst shots”, “strengths and weaknesses”. One row per stroke and direction."
        >
          <AskPrompt text="What are my winning and losing plays?" tags={[]} />
          <AskAnswer answer={BOTH} />
        </Section>
        <Section
          name="2 · A video request — built"
          note="“Show me my aces on video”, “give me a playlist of his double faults”. One row per match that has video, each opening that match's video on those points."
        >
          <AskPrompt text="Show me my aces on video" tags={[]} />
          <AskAnswer answer={VIDEO} />
        </Section>
      </main>
    </div>
  );
}

function Section({
  name,
  note,
  children,
}: {
  name: string;
  note: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1 px-1">
        <h2 className="text-title">{name}</h2>
        <p className="text-body-sm max-w-[75ch]">{note}</p>
      </div>
      <div className="rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] px-10 py-8">
        <div className="mx-auto flex w-full max-w-[720px] flex-col gap-8">
          {children}
        </div>
      </div>
    </section>
  );
}
