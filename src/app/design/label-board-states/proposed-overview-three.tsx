"use client";

import { useState, type ReactNode } from "react";
import { ArrowLeft, X } from "lucide-react";
import { AdminPage } from "@/components/admin/admin-page";
import { PersonAvatar } from "@/components/ui/person-avatar";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";
import { FACES } from "./faces";
import { MINE } from "./fixture";
import { ProposedAdminLanes } from "./proposed-admin";
import { ProposedLabeller } from "./proposed-labeller";
import { read, type Reading } from "./proposed-overview";
import {
  GameStrip,
  HELD,
  LINK,
  OPEN_ROW,
  offText,
} from "./proposed-overview-lean";

/**
 * One short overview, in the three places it could open: a page, a dialog, or
 * a drawer without the video and the lists. The board's cards never change
 * size. Every place says the same four things: whose match, what is wrong,
 * which games, and what to do about it.
 */

export type Place = "page" | "dialog" | "drawer";
export type Case =
  "working" | "published" | "labeller" | "labeller-ready" | "labeller-sent";

const isLabeller = (kind: Case) => kind.startsWith("labeller");

function aboutOf(kind: Case) {
  if (isLabeller(kind))
    return `1.05 h · Express · Due in ${kind === "labeller-sent" ? 9 : 2} h`;
  return kind === "published"
    ? "Harbor State · 0.95 h · Express"
    : "Lakeshore College · 1.30 h · Overdue by 2 h";
}

/** What there is to know, said once. */
function Says({ r, kind, large }: { r: Reading; kind: Case; large?: boolean }) {
  const title = large ? "text-title-lg" : "text-title";
  if (kind === "published") {
    return (
      <div className="flex items-center gap-3">
        <PersonAvatar
          initials="MR"
          photoUrl={FACES["maya-rao"]}
          className="size-9"
        />
        <div className="flex flex-col gap-0.5">
          <p className={title}>Published by Maya Rao</p>
          <p className="text-[13px] text-[var(--ink-600)] tabular-nums">
            6 h ago, 3 h late. {r.live.changed} of {r.live.points} points
            changed.
          </p>
        </div>
      </div>
    );
  }
  if (kind === "labeller-ready" || kind === "labeller-sent") {
    const sent = kind === "labeller-sent";
    return (
      <div className="flex flex-col gap-1">
        <p className={title}>
          {sent ? "Sent back 2 h ago" : "Ready to publish"}
        </p>
        <p className="text-[13px] text-[var(--ink-600)]">
          {sent
            ? MINE.sentBack.sentBack?.note
            : "Nothing left to fix, and both sets match the score."}
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <p className={title}>
        {r.fix} to fix, {r.look} worth a look
      </p>
      <p className="text-[13px] text-[var(--ink-600)] tabular-nums">
        {offText(r)}
        {kind === "working" ? " Lena Kovac, no work in 3 days." : null}
      </p>
    </div>
  );
}

function Buttons({ kind, size }: { kind: Case; size: "sm" | "md" }) {
  const [quiet, main] = {
    working: ["Publish", "Open labelling"],
    published: ["Send back", "Mark checked"],
    labeller: ["Publish", "Continue labelling"],
    "labeller-ready": ["Open labelling", "Publish"],
    "labeller-sent": ["Publish again", "Continue labelling"],
  }[kind];
  return (
    <div className="flex shrink-0 items-center gap-2">
      <button type="button" className={advButton("outline", size)}>
        {quiet}
      </button>
      <button type="button" className={advButton("primary", size)}>
        {main}
      </button>
    </div>
  );
}

/**
 * The rare ways on, as words. A labeller has none here. Upload details are in
 * the labelling screen's menu, where a wrong one gets noticed.
 */
function Links({ kind }: { kind: Case }) {
  if (isLabeller(kind)) return null;
  const words =
    kind === "published"
      ? ["View labelling", "Match report"]
      : ["Match report"];
  return (
    <div className="mr-auto flex items-center gap-5 whitespace-nowrap">
      {words.map((word) => (
        <button key={word} type="button" className={LINK}>
          {word}
        </button>
      ))}
    </div>
  );
}

function CloseButton() {
  return (
    <button
      type="button"
      aria-label="Close"
      className="-mt-1 -mr-1.5 grid size-8 shrink-0 cursor-pointer place-items-center rounded-[var(--radius-button)] text-[var(--ink-600)] hover:bg-[var(--surface-subtle)]"
    >
      <X className="size-4" strokeWidth={1.6} aria-hidden />
    </button>
  );
}

/** The title row the dialog and the drawer share. */
function Title({ name, about }: { name: string; about: string }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-0.5">
        <h2 className="truncate text-[16px] font-medium text-[var(--ink-900)]">
          {name}
        </h2>
        <p className="truncate text-[12px] text-[var(--ink-600)] tabular-nums">
          {about}
        </p>
      </div>
      <CloseButton />
    </div>
  );
}

function Board({ r, kind }: { r: Reading; kind: Case }) {
  if (kind !== "working" && kind !== "published") {
    const held = {
      labeller: HELD.working,
      "labeller-ready": HELD.ready,
      "labeller-sent": HELD.sentBack,
    }[kind];
    return <ProposedLabeller held={held} panel />;
  }
  const row = { ...OPEN_ROW[kind], player1Name: r.names.p1 };
  return <ProposedAdminLanes swap={{ [row.jobId]: row }} open={row.jobId} />;
}

export function OverviewPlace({
  place,
  kind,
  frame,
}: {
  place: Place;
  kind: Case;
  /** The page chrome the board sits in, which differs by who is looking. */
  frame: (children: ReactNode) => ReactNode;
}) {
  const [r] = useState(() =>
    read(
      kind === "published"
        ? "published"
        : kind === "labeller-ready"
          ? "ready"
          : "working",
      isLabeller(kind) ? "labeller" : "admin",
    ),
  );
  const name = isLabeller(kind)
    ? "Your match"
    : `${r.names.p1} vs ${r.names.p2}`;
  const about = aboutOf(kind);

  if (place === "page") {
    return frame(
      <>
        <header className="flex flex-col gap-4">
          <button
            type="button"
            className="flex w-fit cursor-pointer items-center gap-1.5 text-[13px] text-[var(--ink-600)] hover:text-[var(--ink-900)]"
          >
            <ArrowLeft className="size-3.5" strokeWidth={1.5} aria-hidden />
            Labels
          </button>
          <div className="flex items-end justify-between gap-6">
            <div className="flex min-w-0 flex-col gap-2">
              <h1 className="text-display truncate">{name}</h1>
              <p className="text-body-sm tabular-nums">{about}</p>
            </div>
            <Buttons kind={kind} size="md" />
          </div>
        </header>
        <section className="flex flex-col gap-8 border-t border-[var(--border-card)] pt-8">
          <Says r={r} kind={kind} large />
          <div className="max-w-[760px]">
            <GameStrip r={r} tall />
          </div>
          <Links kind={kind} />
        </section>
      </>,
    );
  }

  const board = frame(<Board r={r} kind={kind} />);

  if (place === "dialog") {
    return (
      <>
        {board}
        <div className="fixed inset-0 z-40 bg-black/50" aria-hidden />
        <div
          role="dialog"
          aria-modal="true"
          aria-label={name}
          className="fixed top-1/2 left-1/2 z-50 flex w-[520px] -translate-x-1/2 -translate-y-1/2 flex-col rounded-[var(--radius-card)] bg-[var(--surface-card)] shadow-lg"
        >
          <div className="flex flex-col gap-6 p-6">
            <Title name={name} about={about} />
            <Says r={r} kind={kind} />
            <GameStrip r={r} />
          </div>
          <div className="flex items-center justify-end gap-4 border-t border-[var(--border-card)] px-6 py-4">
            <Links kind={kind} />
            <Buttons kind={kind} size="sm" />
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      {board}
      <aside
        aria-label={name}
        className={cn(
          "fixed inset-y-0 right-0 z-40 flex w-[360px] flex-col gap-6 border-l border-[var(--border-card)] bg-[var(--surface-card)] p-6 shadow-[var(--shadow-dropdown)]",
        )}
      >
        <Title name={name} about={about} />
        <Says r={r} kind={kind} />
        <GameStrip r={r} />
        <div className="[&_button]:flex-1 [&>div]:w-full">
          <Buttons kind={kind} size="md" />
        </div>
        <Links kind={kind} />
      </aside>
    </>
  );
}
