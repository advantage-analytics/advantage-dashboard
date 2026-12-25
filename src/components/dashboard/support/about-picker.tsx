"use client";

import { useState } from "react";
import {
  ChevronDown,
  CreditCard,
  GalleryHorizontalEnd,
  Lightbulb,
  Upload,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { PendingBar } from "@/components/dashboard/loading/pending";
import {
  FloatMenu,
  FloatMenuDivider,
  FloatMenuItem,
  FloatMenuLabel,
} from "@/components/ui/float-menu";
import type { SupportMatchOption } from "@/lib/data/support-server";
import type { SupportTopic } from "@/lib/data/support-view";
import { cn } from "@/lib/utils";

/** What the message is about. A match names its id; nothing is an answer too. */
export interface SupportAbout {
  topic: SupportTopic | null;
  matchId: string | null;
}

export const NO_ABOUT: SupportAbout = { topic: null, matchId: null };

const TOPICS: {
  topic: Exclude<SupportTopic, "match">;
  label: string;
  icon: LucideIcon;
  teamOnly?: boolean;
}[] = [
  { topic: "upload", label: "Uploading a video", icon: Upload },
  { topic: "billing", label: "Plan and billing", icon: CreditCard },
  { topic: "team", label: "My team", icon: UsersRound, teamOnly: true },
  { topic: "idea", label: "An idea", icon: Lightbulb },
];

/** `MethodPills`' look, as buttons: these can all be off. */
function pillClass(on: boolean): string {
  return cn(
    "flex h-[26px] max-w-full cursor-pointer items-center gap-1.5 rounded-[var(--radius-pill)] border px-[11px] text-[12px] transition-colors duration-[var(--duration-hover)] disabled:cursor-default",
    on
      ? "border-[var(--border-medium)] bg-[var(--surface-subtle)] font-medium text-[var(--ink-900)]"
      : "border-[var(--border-hairline)] text-[var(--ink-600)] enabled:hover:bg-[var(--surface-subtle)]",
  );
}

/**
 * "About · optional": every topic in view, and a match behind one pill. The
 * message is the task here, so nothing covers it unless the reader wants a
 * different match. Pressing the chosen topic, or the chosen match in the
 * menu, clears it.
 */
export function AboutPicker({
  value,
  onChange,
  matches,
  loading,
  isTeamWorkspace,
}: {
  value: SupportAbout;
  onChange: (next: SupportAbout) => void;
  matches: readonly SupportMatchOption[];
  /** The matches are still on their way; the topics never wait for them. */
  loading: boolean;
  isTeamWorkspace: boolean;
}) {
  const [open, setOpen] = useState(false);
  const chosen = matches.find((match) => match.id === value.matchId);
  const current = matches.filter((match) => match.isCurrent);
  const recent = matches.filter((match) => !match.isCurrent);

  function pickMatch(id: string) {
    setOpen(false);
    onChange(id === value.matchId ? NO_ABOUT : { topic: "match", matchId: id });
  }

  const rows = (group: readonly SupportMatchOption[]) =>
    group.map((match) => (
      <FloatMenuItem
        key={match.id}
        label={match.label}
        description={
          [match.dayLabel, match.scoreText].filter(Boolean).join(" · ") ||
          undefined
        }
        chosen={match.id === value.matchId}
        icon={
          <GalleryHorizontalEnd
            className="size-[13px] text-[var(--ink-600)]"
            strokeWidth={1.5}
            aria-hidden="true"
          />
        }
        onSelect={() => pickMatch(match.id)}
      />
    ));

  return (
    <div className="flex flex-col gap-2">
      <span
        id="support-about-label"
        className="text-[12px] leading-[1.5] text-[var(--ink-700)]"
      >
        About <span className="text-[var(--ink-600)]">· optional</span>
      </span>
      <div
        role="group"
        aria-labelledby="support-about-label"
        className="flex flex-wrap gap-2"
      >
        {loading || matches.length > 0 ? (
          <FloatMenu
            open={open}
            onOpenChange={setOpen}
            label="Match"
            align="start"
            width={340}
            className="max-h-[min(360px,var(--radix-popover-content-available-height))] overflow-y-auto"
            trigger={
              <button
                type="button"
                disabled={loading}
                aria-haspopup="menu"
                aria-expanded={open}
                className={pillClass(chosen !== undefined)}
              >
                <GalleryHorizontalEnd
                  className="size-[13px] shrink-0"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                {loading ? (
                  <>
                    <span className="sr-only">Loading your matches</span>
                    <PendingBar className="h-2.5 w-20" />
                  </>
                ) : (
                  <span className="truncate">
                    {chosen ? chosen.shortLabel : "A match"}
                  </span>
                )}
                <ChevronDown
                  className="size-3 shrink-0 text-[var(--ink-500)]"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </button>
            }
          >
            {current.length > 0 ? (
              <>
                <FloatMenuLabel>This match</FloatMenuLabel>
                {rows(current)}
              </>
            ) : null}
            {current.length > 0 && recent.length > 0 ? (
              <FloatMenuDivider />
            ) : null}
            {recent.length > 0 ? (
              <>
                <FloatMenuLabel>Recent matches</FloatMenuLabel>
                {rows(recent)}
              </>
            ) : null}
          </FloatMenu>
        ) : null}
        {TOPICS.filter((item) => !item.teamOnly || isTeamWorkspace).map(
          ({ topic, label, icon: Icon }) => {
            const on = value.topic === topic;
            return (
              <button
                key={topic}
                type="button"
                aria-pressed={on}
                onClick={() => onChange(on ? NO_ABOUT : { ...NO_ABOUT, topic })}
                className={pillClass(on)}
              >
                <Icon
                  className="size-[13px] shrink-0"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                {label}
              </button>
            );
          },
        )}
      </div>
    </div>
  );
}
