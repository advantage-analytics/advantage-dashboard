"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { PendingBar } from "@/components/dashboard/loading/pending";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import {
  MatchDetails,
  type MatchDetailsOperations,
} from "@/components/label/match-details";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import type { LabelMatchResult } from "@/lib/data/label-match-server";
import { actionRejectedWith } from "@/lib/ui/action-rejected";

/**
 * "Match details" from the console's ⋯: the board dialog's own details, for a
 * match with no card on the board to open. The match is read when it opens.
 */
export function LabelDetailsDialog({
  sessionId,
  name,
  read,
  operations,
  onSaved,
  onClose,
}: {
  sessionId: string;
  /** "A vs B". */
  name: string;
  read: (sessionId: string) => Promise<LabelMatchResult>;
  operations: MatchDetailsOperations;
  /** A change was saved: the console behind reads itself again. */
  onSaved: () => void;
  onClose: () => void;
}) {
  const [surface, setSurface] = useState<HTMLDivElement | null>(null);
  const [loaded, setLoaded] = useState<LabelMatchResult | null>(null);
  const [saves, setSaves] = useState(0);
  // Only the newest read is kept: a save asks again while one may be running.
  const newest = useRef(0);
  const load = useCallback(async () => {
    const mine = (newest.current += 1);
    const result = await read(sessionId).catch(
      actionRejectedWith("This match could not be read."),
    );
    if (mine === newest.current) setLoaded(result);
  }, [read, sessionId]);
  useEffect(() => {
    void load();
    return () => {
      newest.current += 1;
    };
  }, [load]);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && saves === 0) onClose();
      }}
    >
      <DialogContent
        ref={setSurface}
        hideCloseButton
        data-label-details={sessionId}
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
        // Not clipped: the details' menus mount in here and may hang over the
        // edge. The body below scrolls instead.
        className="flex flex-col gap-0 border-0 p-0 sm:max-w-none"
        style={{
          width: "560px",
          maxWidth: "calc(100vw - 32px)",
          maxHeight: "calc(100dvh - 64px)",
          borderRadius: "var(--radius-card)",
          boxShadow: "var(--shadow-dropdown)",
        }}
      >
        <div className="flex min-h-0 flex-col gap-5 overflow-y-auto p-6 pb-3">
          <div className="flex items-start justify-between gap-4">
            <DialogTitle className="min-w-0 truncate text-left text-[16px] text-[var(--ink-900)]">
              {name}
            </DialogTitle>
            <ChromeTooltip label="Close">
              <DialogClose
                aria-label="Close"
                className="-mt-1 -mr-1.5 grid size-8 shrink-0 cursor-pointer place-items-center rounded-[var(--radius-button)] text-[var(--ink-600)] transition-colors outline-none hover:bg-[var(--surface-subtle)] focus-visible:shadow-[var(--focus-ring)]"
              >
                <X className="size-4" strokeWidth={1.6} aria-hidden="true" />
              </DialogClose>
            </ChromeTooltip>
          </div>
          {loaded === null ? (
            <ReadingDetails />
          ) : "ok" in loaded ? (
            <MatchDetails
              match={loaded.match}
              audience="admin"
              operations={operations}
              container={surface}
              onSaved={async () => {
                onSaved();
                await load();
              }}
              onSaving={(running) => setSaves((n) => n + (running ? 1 : -1))}
            />
          ) : (
            <p role="alert" className="pb-3 text-[13px] text-[var(--ink-700)]">
              {loaded.error}{" "}
              <button
                type="button"
                onClick={() => {
                  setLoaded(null);
                  void load();
                }}
                className="cursor-pointer rounded-[var(--radius-cell)] font-medium text-[var(--blue)] transition-colors outline-none hover:text-[var(--blue-hover)] focus-visible:shadow-[var(--focus-ring)]"
              >
                Try again
              </button>
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The details while they are read: the heading, and a bar per line. */
function ReadingDetails() {
  return (
    <div role="status" aria-label="Loading the match details">
      <div className="flex flex-col gap-1">
        <h3 className="text-title">Match details</h3>
        <span className="flex h-5 items-center" aria-hidden="true">
          <PendingBar className="h-3 w-72" />
        </span>
      </div>
      <div className="mt-5 flex flex-col" aria-hidden="true">
        {["w-40", "w-36", "w-12", "w-12", "w-12", "w-12", "w-14", "w-12"].map(
          (width, i) => (
            <span key={i} className="flex h-10 items-center justify-between">
              <PendingBar className={`h-3 ${width}`} />
              <PendingBar className="h-3 w-28" />
            </span>
          ),
        )}
      </div>
    </div>
  );
}
