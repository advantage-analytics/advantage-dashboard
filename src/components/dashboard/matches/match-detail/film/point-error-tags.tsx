"use client";

import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MoreHorizontal } from "lucide-react";

import {
  FloatMenu,
  FloatMenuDivider,
  FloatMenuItem,
} from "@/components/ui/float-menu";
import type { MatchPoint } from "@/lib/data/match-points-server";
import {
  loadMatchErrorTags,
  setPointErrorTag,
} from "@/lib/data/point-error-tags";
import {
  advantageErrorKind,
  errorTagLine,
  isTaggableError,
  shownErrorKind,
  tagForChoice,
  type ErrorKind,
  type PointErrorTag,
} from "@/lib/data/point-error-tags-logic";
import { cn } from "@/lib/utils";
import {
  FilmDarkMenu,
  FilmDarkMenuDivider,
  FilmDarkMenuItem,
} from "./film-dark-menu";
import type { FilmListTone } from "./point-list-tone";

/**
 * Forced or unforced: the workspace's own call on an error, on a match
 * Verified by Advantage or one its owner has finished checking
 * (`point-error-tags-logic.ts` has the rules, the database enforces them).
 *
 * The provider loads the match's tags once and holds them; a row reads its
 * own tag and, for whoever may tag, draws a ⋯ on an error with the two
 * kinds. A write is optimistic and put back if the database refuses it.
 * With no provider (the share page, the sample, a match still to be checked)
 * a row draws nothing of this.
 */

interface PointErrorTags {
  tags: ReadonlyMap<string, PointErrorTag>;
  names: ReadonlyMap<string, string | null>;
  viewerId: string | null;
  /** The viewer may set a tag (`canTagErrors`). */
  canTag: boolean;
  /** Advantage judged this match's errors, so it has a call of its own. */
  judged: boolean;
  /** Set, replace or (null) remove a point's tag. */
  set: (pointId: string, kind: ErrorKind | null) => void;
  /** "Flag for Advantage to review", where a report may be sent. */
  flag: ((point: MatchPoint) => void) | null;
}

const PointErrorTagsContext = createContext<PointErrorTags | null>(null);

export function PointErrorTagsProvider({
  supabase,
  matchId,
  pointIds,
  enabled,
  canTag,
  judged,
  viewerId,
  flag,
  children,
}: {
  supabase: SupabaseClient;
  matchId: string;
  pointIds: string[];
  /** A verified or fully checked match, on a report that is not read-only. */
  enabled: boolean;
  canTag: boolean;
  judged: boolean;
  viewerId: string | null;
  flag: ((point: MatchPoint) => void) | null;
  children: ReactNode;
}) {
  const [tags, setTags] = useState<ReadonlyMap<string, PointErrorTag>>(
    () => new Map(),
  );
  const [names, setNames] = useState<ReadonlyMap<string, string | null>>(
    () => new Map(),
  );
  // One stable key: the provider above hands a fresh array on every toggle.
  const idsKey = pointIds.join(",");
  useEffect(() => {
    // Nothing to ask about a match with no points.
    if (!enabled || idsKey === "") return;
    let live = true;
    void loadMatchErrorTags(supabase, matchId, idsKey.split(",")).then(
      (result) => {
        // A failed read draws no tags; the rows keep Advantage's call.
        if (!live || !result.ok) return;
        setTags(new Map(result.data.tags.map((tag) => [tag.pointId, tag])));
        setNames(result.data.names);
      },
    );
    return () => {
      live = false;
    };
  }, [supabase, matchId, idsKey, enabled]);

  // What the rows read now, for a write to put back if it is refused.
  const tagsRef = useRef(tags);
  useEffect(() => {
    tagsRef.current = tags;
  }, [tags]);
  const set = useCallback(
    (pointId: string, kind: ErrorKind | null) => {
      const before = tagsRef.current.get(pointId);
      const put = (tag: PointErrorTag | undefined) =>
        setTags((current) => {
          const next = new Map(current);
          if (tag) next.set(pointId, tag);
          else next.delete(pointId);
          return next;
        });
      put(
        kind === null
          ? undefined
          : {
              pointId,
              kind,
              taggedBy: viewerId,
              taggedAt: new Date().toISOString(),
            },
      );
      void setPointErrorTag(supabase, pointId, kind).then((result) => {
        // Refused: the row goes back to what it said.
        if (!result.ok) put(before);
      });
    },
    [supabase, viewerId],
  );

  const value = useMemo(
    () => ({ tags, names, viewerId, canTag, judged, set, flag }),
    [tags, names, viewerId, canTag, judged, set, flag],
  );
  // Always the same element: `enabled` turns with a check being saved or
  // undone, and a root that changed type would remount the film room under
  // it, player and all.
  return (
    <PointErrorTagsContext value={enabled ? value : null}>
      {children}
    </PointErrorTagsContext>
  );
}

/**
 * The row's second line for a tagged point, or null to keep its own. Only
 * while the point still ends on an error: a later check can turn it into a
 * winner, and a tag left on it says nothing.
 */
export function usePointErrorTagLine(point: MatchPoint): string | null {
  const held = use(PointErrorTagsContext);
  if (!held || !isTaggableError(point.resultType)) return null;
  return errorTagLine(held.tags.get(point.id), held.names, held.viewerId);
}

/** Whether this row draws the ⋯: an error, for someone who may tag it. */
export function usePointErrorMenuShown(point: MatchPoint): boolean {
  const held = use(PointErrorTagsContext);
  return Boolean(held?.canTag) && isTaggableError(point.resultType);
}

/**
 * The error's ⋯: Forced error, Unforced error, and Flag for Advantage to
 * review. The kind Advantage called says so under its name; the check sits on
 * what the point reads as now. Choosing Advantage's own kind removes the tag.
 */
export function PointErrorMenu({
  point,
  tone,
  className,
}: {
  point: MatchPoint;
  tone: FilmListTone;
  className?: string;
}) {
  const held = use(PointErrorTagsContext);
  const [open, setOpen] = useState(false);
  if (!held) return null;
  const tag = held.tags.get(point.id);
  const advantage = advantageErrorKind(point.resultType, held.judged);
  const shown = shownErrorKind(tag, advantage);
  const choose = (kind: ErrorKind) => {
    const next = tagForChoice(kind, tag, advantage);
    if (next !== undefined) held.set(point.id, next);
    setOpen(false);
  };
  const dark = tone === "dark";
  const trigger = (
    <button
      type="button"
      aria-label="Forced or unforced"
      aria-haspopup="menu"
      aria-expanded={open}
      data-error-menu=""
      onClick={(e) => e.stopPropagation()}
      className={cn(
        "inline-flex size-[22px] cursor-pointer items-center justify-center rounded-[var(--radius-button)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
        dark
          ? "text-white/75 hover:bg-white/[0.14] hover:text-white"
          : "text-[var(--ink-600)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)]",
        open &&
          (dark
            ? "bg-white/[0.14] text-white"
            : "bg-[var(--surface-subtle)] text-[var(--ink-900)]"),
        className,
      )}
    >
      <MoreHorizontal
        className="size-3.5"
        strokeWidth={1.8}
        aria-hidden="true"
      />
    </button>
  );
  const rows = (["forced", "unforced"] as const).map((kind) => ({
    kind,
    label: kind === "forced" ? "Forced error" : "Unforced error",
    description: advantage === kind ? "Advantage’s call" : undefined,
    chosen: shown === kind,
  }));
  const flag = held.flag;
  const onFlag = flag
    ? () => {
        setOpen(false);
        flag(point);
      }
    : null;
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    // The row is a button of its own: nothing in the menu reaches it.
    <span onClick={stop} onKeyDown={stop} className="contents">
      {dark ? (
        <FilmDarkMenu
          open={open}
          onOpenChange={setOpen}
          label="Forced or unforced"
          width={236}
          trigger={trigger}
        >
          {rows.map((row) => (
            <FilmDarkMenuItem
              key={row.kind}
              label={row.label}
              description={row.description}
              chosen={row.chosen}
              onSelect={() => choose(row.kind)}
            />
          ))}
          {onFlag ? (
            <>
              <FilmDarkMenuDivider />
              <FilmDarkMenuItem
                label="Flag for Advantage to review"
                onSelect={onFlag}
              />
            </>
          ) : null}
        </FilmDarkMenu>
      ) : (
        <FloatMenu
          open={open}
          onOpenChange={setOpen}
          label="Forced or unforced"
          width={236}
          align="end"
          trigger={trigger}
        >
          {rows.map((row) => (
            <FloatMenuItem
              key={row.kind}
              label={row.label}
              description={row.description}
              chosen={row.chosen}
              onSelect={() => choose(row.kind)}
            />
          ))}
          {onFlag ? (
            <>
              <FloatMenuDivider />
              <FloatMenuItem
                label="Flag for Advantage to review"
                onSelect={onFlag}
              />
            </>
          ) : null}
        </FloatMenu>
      )}
    </span>
  );
}
