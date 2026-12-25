"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import {
  Brain,
  Calendar,
  ChartLine,
  ChartScatter,
  CornerDownRight,
  Eye,
  EyeOff,
  Folder,
  Plus,
  Table2,
  Video,
  type LucideIcon,
} from "lucide-react";

import { findShowMeMatch } from "@/app/dashboard/whats-new-actions";
import { useGuardedPush } from "@/components/dashboard/leave-guard-context";
import type { Feature, WhatsNewEntry } from "@/lib/onboarding/whats-new";
import { cn } from "@/lib/utils";

/**
 * What's new, in the account menu's own popover: one entry per feature, a
 * small picture of where it lives, what it does in a line, and "Show me",
 * which opens one of the viewer's own matches on that feature's tour. With no
 * match that fits, the entry says what is missing in the link's place.
 *
 * The pictures are drawn, not screenshots: they follow the app's colours and
 * weigh nothing. They say nothing to a screen reader, which has the title.
 */
export function WhatsNewPanel({
  entries,
  staff,
  onLeave,
}: {
  entries: readonly WhatsNewEntry[];
  /** A team's staff see the eyes players do not have. */
  staff: boolean;
  /** A match was found and is opening: the menu closes. */
  onLeave: () => void;
}) {
  // The menu row that opened this is gone, so focus comes here with it.
  const section = useRef<HTMLElement>(null);
  useEffect(() => section.current?.focus(), []);
  return (
    <section
      ref={section}
      tabIndex={-1}
      aria-label="What’s new"
      className="outline-none"
    >
      <h2 className="px-4 pt-3.5 pb-3 text-[13px] leading-[18px] font-medium text-[var(--ink-900)]">
        What’s new
      </h2>
      {entries.map((entry) => (
        <Entry
          key={entry.feature}
          entry={entry}
          staff={staff}
          onLeave={onLeave}
        />
      ))}
    </section>
  );
}

function Entry({
  entry,
  staff,
  onLeave,
}: {
  entry: WhatsNewEntry;
  staff: boolean;
  onLeave: () => void;
}) {
  const push = useGuardedPush();
  const [finding, startFinding] = useTransition();
  const [none, setNone] = useState(false);
  const show = () =>
    startFinding(async () => {
      // Offline or refused reads as none found; a second press asks again.
      const href = await findShowMeMatch(entry.feature).catch(() => null);
      if (!href) {
        setNone(true);
        return;
      }
      onLeave();
      push(href);
    });
  return (
    <div className="px-2 pb-2">
      <div
        aria-hidden="true"
        className="relative h-32 overflow-hidden rounded-[var(--radius-element)] bg-[color-mix(in_srgb,var(--blue-soft),var(--ink-200))]"
      >
        <Picture feature={entry.feature} staff={staff} />
        <div className="absolute inset-0 rounded-[inherit] shadow-[inset_0_0_0_1px_rgba(13,13,13,0.08)]" />
      </div>
      <div className="flex items-start gap-3 px-2 pt-2.5 pb-2 text-[12px] leading-[18px]">
        <div className="min-w-0 flex-1">
          <h3 className="text-[13px] leading-[18px] font-medium text-[var(--ink-900)]">
            {entry.title}
          </h3>
          <p className="text-[var(--ink-600)]">
            {none
              ? "You need a match with analyzed video to try this."
              : entry.body}
          </p>
        </div>
        {!none && (
          <button
            type="button"
            onClick={show}
            disabled={finding}
            aria-busy={finding || undefined}
            aria-label={`Show me ${entry.title}`}
            className="shrink-0 cursor-pointer rounded-[var(--radius-cell)] font-medium text-[var(--blue)] transition-colors duration-[var(--duration-hover)] hover:text-[var(--blue-hover)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none disabled:cursor-default disabled:opacity-50"
          >
            Show me
          </button>
        )}
      </div>
    </div>
  );
}

/* ── The pictures ──────────────────────────────────────────────────────── */

const WINDOW_SHADOW =
  "shadow-[0_0_0_1px_rgba(13,13,13,0.06),0_6px_22px_rgba(13,13,13,0.16)]";

function Picture({ feature, staff }: { feature: Feature; staff: boolean }) {
  if (feature === "check-match") return <CheckPicture />;
  return <RailPicture eyes={feature === "player-views"} staff={staff} />;
}

const SHOT_ROW =
  "grid h-8 grid-cols-[22px_62px_66px_60px_1fr_auto] items-center px-3.5 text-[10px] text-white/60";

function ShotRow({ cells }: { cells: readonly string[] }) {
  return (
    <div className={SHOT_ROW}>
      {cells.map((cell, i) => (
        <span
          key={i}
          className={cn(
            i === 0 && "font-mono text-[9px] text-white/40",
            i === 2 && "font-medium text-white/90",
          )}
        >
          {cell}
        </span>
      ))}
    </div>
  );
}

function PictureKey({ children }: { children: string }) {
  return (
    <span className="ml-[5px] rounded-[var(--radius-cell)] bg-white/[0.12] px-1 py-0.5 font-mono text-[9px] leading-none text-white/70">
      {children}
    </span>
  );
}

function CheckPicture() {
  return (
    <div
      className={cn(
        "absolute right-[46px] bottom-[30px] w-[442px] origin-bottom-right scale-[0.67] overflow-hidden rounded-br-[var(--radius-dropdown)] bg-[var(--surface-dark)]",
        WINDOW_SHADOW,
      )}
    >
      <ShotRow cells={["10", "Ellis", "Backhand", "Backspin", "—", "In"]} />
      <ShotRow
        cells={["11", "Avery", "Forehand", "Topspin", "Inside In", "In"]}
      />
      <div className="flex h-[34px] items-center bg-[rgba(252,211,77,0.12)] px-3.5 text-[10px] font-medium text-[rgb(252,211,77)]">
        <CornerDownRight className="size-2.5 shrink-0" strokeWidth={1.6} />
        <span className="ml-3 flex-1 whitespace-nowrap">
          Was this shot out?
        </span>
        <span className="whitespace-nowrap text-white/90">
          Yes, end point
          <PictureKey>Y</PictureKey>
        </span>
        <span className="ml-3.5 text-white/65">
          No
          <PictureKey>N</PictureKey>
        </span>
      </div>
      <ShotRow
        cells={["12", "Ellis", "Forehand", "Flat", "Crosscourt", "In"]}
      />
      <div className="flex h-12 items-center border-t border-white/[0.12] pr-2.5 pl-3.5 text-[12px] text-white/90">
        <span className="flex-1">14 points to check</span>
        <span className="inline-flex h-[30px] items-center rounded-[var(--radius-button)] bg-[var(--blue)] px-[13px] font-medium text-white">
          Done
        </span>
      </div>
    </div>
  );
}

const PICTURE_NAV: readonly LucideIcon[] = [Calendar, Brain, ChartLine, Folder];

/** The match page's rail: the report's views, with the playlists under Video. */
function RailPicture({ eyes, staff }: { eyes: boolean; staff: boolean }) {
  const nav = staff ? PICTURE_NAV : PICTURE_NAV.slice(1);
  return (
    <div
      className={cn(
        "absolute top-0 left-[52px] flex h-[230px] w-[500px] origin-top-left bg-[var(--surface-card)] text-[13px] text-[var(--ink-500)]",
        eyes ? "scale-[0.62]" : "scale-[0.64]",
        WINDOW_SHADOW,
      )}
    >
      <div
        className={cn(
          "w-[60px] border-r border-[var(--border-hairline)]",
          eyes ? "-mt-1.5" : "-mt-3.5",
        )}
      >
        {nav.map((Icon, i) => (
          <span key={i} className="flex h-11 items-center justify-center">
            <Icon className="size-4" strokeWidth={1.5} />
          </span>
        ))}
      </div>
      <div
        className={cn(
          "w-[300px] border-r border-[var(--border-hairline)] px-3",
          eyes ? "pt-1" : "-mt-9",
        )}
      >
        <PictureView icon={Table2} label="Statistics">
          {eyes && <EyeOff className="size-[15px]" strokeWidth={1.5} />}
        </PictureView>
        <PictureView icon={ChartScatter} label="Visualizations" lit={eyes}>
          {eyes && <Eye className="size-[15px]" strokeWidth={1.5} />}
        </PictureView>
        <PictureView icon={Video} label="Video" open />
        <div className="ml-[19px] flex flex-col gap-0.5 border-l border-[var(--border-hairline)] pl-[19px]">
          <PicturePlaylist name="All points" count={87} staff={staff} />
          <PicturePlaylist name="Break points" count={13} staff={staff} lit>
            {staff && <Eye className="size-3.5" strokeWidth={1.5} />}
          </PicturePlaylist>
          <span className="flex h-8 items-center gap-2 px-2.5 text-[var(--blue)]">
            <Plus className="size-3" strokeWidth={1.5} />
            New playlist
          </span>
        </div>
      </div>
    </div>
  );
}

function PictureView({
  icon: Icon,
  label,
  lit = false,
  open = false,
  children,
}: {
  icon: LucideIcon;
  label: string;
  lit?: boolean;
  open?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "flex h-[41px] items-center gap-[13px] rounded-[var(--radius-element)] px-3",
        (lit || open) && "text-[var(--ink-900)]",
        lit && "bg-[var(--surface-subtle)]",
        open && "font-medium",
      )}
    >
      <Icon className="size-[15px]" strokeWidth={1.5} />
      <span className="flex-1">{label}</span>
      {children}
    </span>
  );
}

function PicturePlaylist({
  name,
  count,
  staff,
  lit = false,
  children,
}: {
  name: string;
  count: number;
  staff: boolean;
  lit?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "flex h-8 items-center gap-2 rounded-[var(--radius-element)] px-2.5 text-[var(--ink-700)]",
        lit && "bg-[var(--surface-subtle)] font-medium text-[var(--ink-900)]",
      )}
    >
      <span className="flex-1">{name}</span>
      <span className="font-mono text-[10px] font-normal text-[var(--ink-600)]">
        {count}
      </span>
      {children ?? (staff && <span className="w-3.5" />)}
    </span>
  );
}
