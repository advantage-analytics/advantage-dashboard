"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Film } from "lucide-react";

import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import { MAX_VIDEO_SIZE_BYTES } from "@/lib/services/splitstep/config";
import { advButton } from "@/lib/ui/adv-button";
import { addVideoHref } from "@/lib/matches/add-video-href";

/**
 * The Film room with no film (artboard 46d, lines 1199–1211).
 *
 * ── The size cap is read, not typed ─────────────────────────────────────────
 * The artboard says "MP4 up to 4 GB". That number is invented — the real cap
 * is `MAX_VIDEO_SIZE_BYTES`, the vendor's enforced bound of "less than
 * 16,000,000,000 bytes". Importing the constant means this line cannot
 * drift from the file picker that actually rejects uploads.
 *
 * `Math.round`, not `Math.floor`: the constant is 16e9 − 1, so flooring would
 * print "15 GB" and understate the cap by a gigabyte — the same class of
 * copy-vs-reality mistake as the artboard's 4.
 *
 * ── A SwingVision match has no offer ────────────────────────────────────────
 * An export carries statistics and no film, and film cannot be added to one:
 * the sentence says where the statistics came from and nothing is offered.
 * `sourceProvider` is also null for a match typed in by hand, and `splitstep`
 * for a video-analysed match with no playable file left — neither imported
 * anything from SwingVision, so they get copy that is true for them.
 *
 * ── Where the CTAs go ───────────────────────────────────────────────────────
 * "Add video" attaches the film to THIS match (`/dashboard/matches/new?match=`)
 * when it was typed in by hand. A match with a source still starts a new
 * upload: a video match whose film was reclaimed already has its analysis.
 * There is no import-only route, so "Import from SwingVision" lands on the
 * plain wizard.
 */

const MAX_VIDEO_GB = Math.round(MAX_VIDEO_SIZE_BYTES / 1_000_000_000);

export function FilmEmptyState({
  readOnly = false,
}: {
  /**
   * `MatchReportMeta.readOnly`, resolved by `FilmTab`. The sentence stays and
   * no offer is drawn, since nothing on a read-only report is the viewer's to
   * add to.
   */
  readOnly?: boolean;
}) {
  const { match } = useMatchData();
  return (
    <NoFilm sourceProvider={match.sourceProvider}>
      {!readOnly && offersVideo(match.sourceProvider) && (
        <>
          <div className="flex items-center gap-3.5 pt-1">
            <Link
              href={addVideoHref(match.sourceProvider ? null : match.id)}
              className={advButton("primary", "md")}
              data-testid="film-action-add"
            >
              Add video
            </Link>
            <Link
              href="/dashboard/matches/new"
              className="text-[11px] font-medium text-[var(--blue)]"
            >
              Import from SwingVision
            </Link>
          </div>

          <span
            className="text-micro pt-0.5"
            style={{ color: "var(--ink-600)" }}
          >
            MP4 up to {MAX_VIDEO_GB} GB · We index the points, you keep the file
          </span>
        </>
      )}
    </NoFilm>
  );
}

/** Whether a match with no film can be given one: never a SwingVision one. */
export function offersVideo(sourceProvider: string | null | undefined) {
  return sourceProvider !== "swing-vision";
}

/**
 * The sentence, which only the match's source decides, so the page can say it
 * while the rest is on its way (`NoFilmPending`).
 */
export function NoFilm({
  sourceProvider,
  children,
}: {
  sourceProvider: string | null | undefined;
  /** The way to add one. */
  children?: ReactNode;
}) {
  const fromSwingVision = sourceProvider === "swing-vision";

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 py-16 pb-[72px] text-center">
      <Film
        className="h-7 w-7 text-[var(--ink-300)]"
        strokeWidth={1.5}
        aria-hidden="true"
      />
      <div className="h-px w-6 bg-[var(--border-medium)]" aria-hidden="true" />

      <div className="flex max-w-[420px] flex-col items-center gap-2">
        <h2 className="text-title" style={{ fontSize: "16px" }}>
          No video for this match
        </h2>
        <p
          className="text-body-sm [text-wrap:pretty]"
          style={{ color: "var(--ink-600)" }}
        >
          {fromSwingVision
            ? "The statistics came from a SwingVision export. There is no film for this match."
            : "There is no film on file for this match. Add it and every point becomes a clip you can jump to."}
        </p>
      </div>

      {children}
    </div>
  );
}
