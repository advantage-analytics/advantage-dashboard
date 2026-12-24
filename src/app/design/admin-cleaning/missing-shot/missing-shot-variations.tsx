"use client";

import type { ReactNode } from "react";
import { CornerDownRight, Plus } from "lucide-react";
import {
  AMBER_SUGGESTION_INK,
  BlackTextAction,
  KeyCaps,
  QUESTION_GROUND,
} from "@/components/admin/labels/label-black-parts";
import {
  BlackShotsWell,
  SHOT_TRACKS,
} from "@/components/admin/labels/label-black-shot-row";
import type {
  EditContext,
  LabelRowOperations,
} from "@/components/admin/labels/label-row-parts";
import type { LabelMarks } from "@/lib/services/labels/marks";
import { cn } from "@/lib/utils";
import { NAMES, missingShotGame } from "../fixture";

const { points, suggestions } = missingShotGame();
const POINT = points.find((p) => p.id === suggestions[0].pointId)!;
const [SERVE] = POINT.shots;
const NO_MARKS = { points: {}, shots: {}, serveSides: {} };
const noop = () => {};
const OPERATIONS = new Proxy({} as LabelRowOperations, { get: () => noop });

function edit(asked: boolean): EditContext {
  return {
    editable: true,
    names: NAMES,
    selectedShotId: null,
    armedSlotAfterShotId: asked ? SERVE.id : null,
    onSelectShot: noop,
    onPatchPoint: noop,
    onPatchShot: noop,
    operations: OPERATIONS,
    points,
  } as unknown as EditContext;
}

const ROW = `${SHOT_TRACKS} grid items-center gap-x-2 px-[14px] text-[11px] leading-[14px]`;

/** A's answers: two while a flag jump asks, one key at rest. */
function Answers({ asked, no = "No" }: { asked: boolean; no?: string }) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      <BlackTextAction answer small ink="plain">
        Add
        <KeyCaps keys={asked ? "Y" : "A"} className="ml-1.5" />
      </BlackTextAction>
      <BlackTextAction answer small ink="muted">
        {no}
        {asked ? <KeyCaps keys="N" className="ml-1.5" /> : null}
      </BlackTextAction>
    </span>
  );
}

/** The other questions' own row: arrow, words, answers. */
function SameAsOthers({ asked }: { asked: boolean }) {
  return (
    <div
      className={cn(
        "flex h-[28px] items-center pr-2 pl-[14px] text-[10px] leading-[13px] font-medium",
        QUESTION_GROUND,
      )}
    >
      <CornerDownRight
        className="mr-5 size-[10px] shrink-0"
        style={{ color: AMBER_SUGGESTION_INK }}
        strokeWidth={1.6}
        aria-hidden="true"
      />
      <span
        className="mr-auto min-w-0 truncate"
        style={{ color: AMBER_SUGGESTION_INK }}
      >
        Missing shot by {NAMES.p2}?
      </span>
      <Answers asked={asked} />
    </div>
  );
}

/** A thin seam between the two strokes, where the shot would go. */
function Seam({ asked }: { asked: boolean }) {
  return (
    <div className="flex h-[22px] items-center gap-2 pr-2 pl-[14px] text-[10px] leading-[13px] font-medium">
      <Plus
        className="mr-3 size-[10px] shrink-0"
        style={{ color: AMBER_SUGGESTION_INK }}
        strokeWidth={2}
        aria-hidden="true"
      />
      <span className="shrink-0" style={{ color: AMBER_SUGGESTION_INK }}>
        Missing shot by {NAMES.p2}?
      </span>
      <span
        aria-hidden="true"
        className="h-px min-w-0 flex-1 bg-[rgb(252,211,77)]/[0.22]"
      />
      <Answers asked={asked} />
    </div>
  );
}

/** The shot as it would be added, faint, in the columns it would fill. */
function Ghost({ asked }: { asked: boolean }) {
  return (
    <div className={cn(ROW, "h-[28px] text-white/50")}>
      <Plus
        className="size-2.5"
        style={{ color: AMBER_SUGGESTION_INK }}
        strokeWidth={2}
        aria-hidden="true"
      />
      <span className="mono tabular text-[10px]">11:29.4</span>
      <span className="truncate">{NAMES.p2}</span>
      <span className="truncate" style={{ color: AMBER_SUGGESTION_INK }}>
        Missing?
      </span>
      <span className="col-[5/-1] -mr-[6px] flex justify-end">
        <Answers asked={asked} />
      </span>
    </div>
  );
}

function Well({ children }: { children: ReactNode }) {
  return (
    <div className="bg-[var(--surface-dark)] py-2 text-white [--rail-amber:rgba(252,211,77,1)]">
      {children}
    </div>
  );
}

/**
 * The real well with its own row left out and `children` between the first
 * stroke and the second: two wells, the first cut to the serve.
 */
function Around({ children }: { children: ReactNode }) {
  const marks = { ...NO_MARKS, suggestions: [] } as unknown as LabelMarks;
  const well = (
    <BlackShotsWell
      point={POINT}
      edit={edit(false)}
      marks={marks}
      animate={false}
    />
  );
  return (
    <div className="grid">
      <div className="h-[34px] overflow-hidden">{well}</div>
      <div className="bg-white/[0.035]">{children}</div>
      <div className="overflow-hidden">
        <div className="-mt-[34px]">{well}</div>
      </div>
    </div>
  );
}

const BOARDS: [string, string, (asked: boolean) => ReactNode][] = [
  [
    "now",
    "Built, from A",
    (asked) => (
      <BlackShotsWell
        point={POINT}
        edit={edit(asked)}
        marks={{ ...NO_MARKS, suggestions } as unknown as LabelMarks}
        animate={false}
      />
    ),
  ],
  [
    "A",
    "A · Like the other questions",
    (asked) => (
      <Around>
        <SameAsOthers asked={asked} />
      </Around>
    ),
  ],
  [
    "B",
    "B · A thin line in the gap",
    (asked) => (
      <Around>
        <Seam asked={asked} />
      </Around>
    ),
  ],
  [
    "C",
    "C · The shot it would add",
    (asked) => (
      <Around>
        <Ghost asked={asked} />
      </Around>
    ),
  ],
];

export function MissingShotVariations() {
  return (
    <main className="min-h-dvh bg-[var(--surface-dark-hover)] p-8 font-sans text-white">
      <h1 className="text-[16px] leading-6 font-medium">
        Missing shot row variations
      </h1>
      <div className="mt-6 grid grid-cols-[640px_640px] gap-x-8 gap-y-8">
        {BOARDS.flatMap(([id, title, draw]) =>
          [false, true].map((asked) => (
            <section key={`${id}-${asked}`}>
              <h2 className="mb-3 text-[14px] leading-5 font-medium">
                {title}
                <span className="text-white/60">
                  {asked ? " · after jumping to the flag" : " · point open"}
                </span>
              </h2>
              <div data-board={`${id}-${asked ? "asked" : "open"}`}>
                <Well>{draw(asked)}</Well>
              </div>
            </section>
          )),
        )}
      </div>
    </main>
  );
}
