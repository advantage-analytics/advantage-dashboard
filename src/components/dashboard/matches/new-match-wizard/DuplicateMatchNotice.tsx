import { useEffect, useRef } from "react";
import { ArrowUpRight } from "lucide-react";
import { SettledNotice, WarningGlyph } from "./ImportIdentityNotice";
import { noticeEnterCls, warningStripCls } from "./styles";

/** The newest match already on file that this upload looks like. */
export interface DuplicateMatch {
  /** Its report, or its page while it is still analysing. */
  href: string;
  /** When it was uploaded, already worded ("5 h ago", "on Dec 22"); null when unknown. */
  uploaded: string | null;
  /** The picked video is the same length as that match's, to the second. */
  sameLength: boolean;
}

/**
 * "You already uploaded this match" — one line at the top of the details
 * step, shown when the same uploader (or their team) has a match with the
 * same two players on the same day.
 *
 * A warning, never a refusal: two players do meet twice in a day, and a
 * second cut of the same film is sometimes what the person means to upload.
 * Save match waits until "Upload anyway" is pressed; leaving instead is the
 * footer's Cancel, so the strip does not offer it a second time.
 *
 * The wizard's one-line warning (`primitives.md` › Notice strips): bold lead,
 * one short clause, then pushed right the quiet action and the one strong
 * one. "View match" opens in a new tab — leaving this page would drop the
 * picked video. Pressed, the strip collapses to the grey settled line with
 * Change.
 */
export function DuplicateMatchNotice({
  existing,
  count = 1,
  team,
  again,
  onUploadAgain,
  onChange,
}: {
  existing: DuplicateMatch;
  /** How many matches on file it looks like; `existing` is the newest. */
  count?: number;
  /** A team workspace: the match is the team's, not "yours". */
  team: boolean;
  /** "Upload anyway" was pressed. */
  again: boolean;
  onUploadAgain: () => void;
  onChange: () => void;
}) {
  // It can arrive while the person is typing further down the step (a
  // scouting upload names its players below): bring it to them, once.
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { top, bottom } = el.getBoundingClientRect();
    if (top >= 0 && bottom <= window.innerHeight) return;
    el.scrollIntoView({
      block: "center",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth",
    });
  }, []);

  if (again) {
    return (
      <SettledNotice
        message="Uploading it again as a new match."
        onChange={onChange}
      />
    );
  }
  const owner = team ? "Your team" : "You";
  const times = count > 1 ? ` ${count} times` : "";
  // "5 h ago, same video length." — either half may be missing.
  const parts = [
    existing.uploaded &&
      (count > 1 ? `last ${existing.uploaded}` : existing.uploaded),
    existing.sameLength && "same video length",
  ].filter((part): part is string => Boolean(part));
  const joined = parts.join(", ");
  const detail = joined
    ? `${joined.charAt(0).toUpperCase()}${joined.slice(1)}.`
    : "";
  return (
    <div
      ref={ref}
      role="status"
      aria-live="polite"
      className={`${warningStripCls} ${noticeEnterCls} flex-wrap gap-x-3 gap-y-1.5`}
    >
      <WarningGlyph />
      <p className="min-w-[14rem] flex-1">
        <b className="font-medium">
          {owner} already uploaded this match{times}.
        </b>{" "}
        {detail}
      </p>
      <div className="flex items-center gap-3">
        <a
          href={existing.href}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-0.5 rounded-[var(--radius-cell)] whitespace-nowrap opacity-70 transition-opacity duration-[var(--duration-fast)] hover:opacity-100"
        >
          View match
          <ArrowUpRight
            className="size-3"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
        <button
          type="button"
          onClick={onUploadAgain}
          className="cursor-pointer rounded-[var(--radius-cell)] font-medium whitespace-nowrap underline decoration-[var(--warning-border)] underline-offset-[3px] transition-colors duration-[var(--duration-fast)] hover:decoration-[var(--warning-text)]"
        >
          Upload anyway
        </button>
      </div>
    </div>
  );
}
