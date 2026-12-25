"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { ChevronRight, X } from "lucide-react";
import { LabelConfirmDialog } from "@/components/admin/labels/label-confirm-dialog";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { IntentLink } from "@/components/dashboard/shared/intent-link";
import { PendingBar } from "@/components/dashboard/loading/pending";
import {
  MatchDetails,
  type MatchDetailsOperations,
} from "@/components/label/match-details";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { PersonAvatar } from "@/components/ui/person-avatar";
import type { MatchKey, MatchReads } from "@/components/label/match-reads";
import type {
  LabelMatch,
  LabelMatchResult,
} from "@/lib/data/label-match-server";
import { getInitials } from "@/lib/data/match-utils";
import type {
  LabelMatchSummary,
  LeftTone,
} from "@/lib/services/labels/match-summary";
import { actionRejected } from "@/lib/ui/action-rejected";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";

/**
 * A match, opened from its card on either label board: what is left on it
 * first, each kind of problem a link to its first point, then the way on. The
 * same dialog turns to the match's details ("Match details").
 *
 * Reading it writes nothing. The console, one press away, is where the work
 * is; Publish asks here with the console's own confirm and its open items.
 *
 * The board owns the row, so what a card already knows (the name, who holds
 * it, when it was published) is on screen at once and only the list waits.
 */

export interface MatchDialogOperations extends MatchDetailsOperations {
  read: (sessionId: string) => Promise<LabelMatchResult>;
  publish: (sessionId: string) => Promise<object>;
}

export interface MatchDialogProps {
  audience: "admin" | "labeller";
  /** Null: nobody has started it, so there is nothing to read yet. */
  opened: MatchKey | null;
  /** The board's readings, most of them made before the card was pressed. */
  reads: MatchReads;
  /** "A vs B", or "Your match" for a labeller. */
  name: string;
  /** "Lakeshore College · 1.30 h · Overdue by 2 h". */
  about: string;
  /** Who has it, as a sentence: "Lena Kovac, no work in 3 days." */
  who?: string;
  /** Set on a published match: who published it and when. */
  published?: { by: string; photoUrl: string | null; when: string } | null;
  /** Set on a match an admin sent back: how long ago, and the note. */
  sentBack?: { ago: string; note: string } | null;
  /** The console, at a point when one is given. */
  hrefFor: (pointId?: string) => string;
  /** The console button's words; "Open labelling" unless given. */
  openLabel?: string;
  /** The player's report. An admin's link. */
  reportHref?: string;
  operations: MatchDialogOperations;
  /** Starts a match nobody has started, then opens it. */
  start?: { run: () => void; pending: boolean; error: string | null };
  /** A published match's answers (Send back, Mark checked). */
  publishedActions?: ReactNode;
  /** Publish landed. The board closes the dialog and reads itself again. */
  onPublished: () => void;
  onClose: () => void;
}

const LINK =
  "cursor-pointer rounded-[var(--radius-cell)] font-medium whitespace-nowrap text-[var(--blue)] transition-colors outline-none hover:text-[var(--blue-hover)] focus-visible:shadow-[var(--focus-ring)]";

const TILE: Record<LeftTone, string> = {
  fix: "bg-[var(--warning-border)]",
  look: "shadow-[inset_0_0_0_1.5px_var(--ink-300)]",
};

const LINE = "flex h-10 w-full items-center gap-3 px-3 text-[13px]";

/** "Nothing left to fix, and both sets match the score." */
export function readyText(summary: LabelMatchSummary): string {
  const { gaps, look, setsMatched: sets } = summary;
  if (gaps > 0) {
    return `No flags left to fix. ${gaps === 1 ? "1 gap" : `${gaps} gaps`} still to check.`;
  }
  const match =
    sets === 0
      ? ""
      : `, and ${sets === 1 ? "the set matches" : sets === 2 ? "both sets match" : `all ${sets} sets match`} the score`;
  return `Nothing left to fix${match}.${look > 0 ? ` ${look} worth a look.` : ""}`;
}

function Says({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <h3 className="text-title tabular-nums">{title}</h3>
      {children ? (
        <p className="text-[13px] whitespace-pre-line text-[var(--ink-600)] tabular-nums">
          {children}
        </p>
      ) : null}
    </div>
  );
}

/** What there is to know, said once. */
function Lead({
  match,
  who,
  published,
  sentBack,
}: Pick<MatchDialogProps, "who" | "published" | "sentBack"> & {
  match: LabelMatch;
}) {
  const { summary } = match;
  if (published) {
    const { changed, points } = summary.live;
    return (
      <div className="flex items-center gap-3">
        <PersonAvatar
          initials={getInitials(published.by) || "?"}
          photoUrl={published.photoUrl}
          className="size-9 text-[12px]"
        />
        <Says title={`Published by ${published.by}`}>
          {`${published.when}. ${changed} of ${points} points changed.`}
        </Says>
      </div>
    );
  }
  if (sentBack) {
    return <Says title={`Sent back ${sentBack.ago}`}>{sentBack.note}</Says>;
  }
  if (summary.fix === 0) {
    return (
      <Says title="Ready to publish">
        {[readyText(summary), who].filter(Boolean).join(" ")}
      </Says>
    );
  }
  return (
    <Says
      title={[
        `${summary.fix} to fix`,
        summary.look > 0 ? `${summary.look} worth a look` : null,
      ]
        .filter(Boolean)
        .join(", ")}
    >
      {[summary.scoreOff, who].filter(Boolean).join(" ") || null}
    </Says>
  );
}

/** Everything still open, the amber first; once there is none, what goes out. */
function Rows({
  summary,
  published,
  hrefFor,
}: {
  summary: LabelMatchSummary;
  published: boolean;
  hrefFor: (pointId?: string) => string;
}) {
  const { live, rows } = summary;
  if (published || rows.length === 0) {
    const facts: [string, string][] = [
      ["Points", `${live.points}`],
      ["Points changed by hand", `${live.changed}`],
      ["Shots", `${live.shots}`],
      ["Forced and unforced errors", `${live.forced} and ${live.unforced}`],
    ];
    return (
      <dl className="-mx-3 flex flex-col">
        {facts.map(([what, value]) => (
          <div key={what} className={LINE}>
            <dt className="shrink-0 text-[var(--ink-900)]">{what}</dt>
            <dd className="flex-1 text-right text-[var(--ink-600)] tabular-nums">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    );
  }
  return (
    <ul data-match-left="" className="-mx-3 flex flex-col">
      {rows.map((row) => (
        <li key={`${row.tone}-${row.what}`}>
          <IntentLink
            href={hrefFor(row.pointId)}
            data-match-left-row={row.tone}
            className={cn(
              LINE,
              "rounded-[var(--radius-button)] transition-colors duration-100 outline-none hover:bg-[var(--surface-subtle)] focus-visible:shadow-[var(--focus-ring)]",
            )}
          >
            <span
              role="img"
              aria-label={row.tone === "fix" ? "To fix" : "Worth a look"}
              className={cn("size-3 shrink-0 rounded-[3px]", TILE[row.tone])}
            />
            <span className="max-w-[60%] shrink-0 truncate text-[var(--ink-900)]">
              {row.what}
            </span>
            <span className="min-w-0 flex-1 truncate text-right text-[var(--ink-600)] tabular-nums">
              {row.where}
            </span>
            <ChevronRight
              className="size-3.5 shrink-0 text-[var(--ink-400)]"
              strokeWidth={1.8}
              aria-hidden="true"
            />
          </IntentLink>
        </li>
      ))}
    </ul>
  );
}

/** The list while it is read, in the lines it will land on. */
function Reading() {
  return (
    <div role="status" aria-label="Loading the match">
      <div className="flex flex-col gap-1" aria-hidden="true">
        <span className="flex h-6 items-center">
          <PendingBar className="h-4 w-52" />
        </span>
        <span className="flex h-5 items-center">
          <PendingBar className="h-3 w-80" />
        </span>
      </div>
      <div className="mt-5 flex flex-col" aria-hidden="true">
        {["w-32", "w-44", "w-36", "w-48"].map((width) => (
          <span key={width} className="flex h-10 items-center justify-between">
            <PendingBar className={cn("h-3", width)} />
            <PendingBar className="h-3 w-24" />
          </span>
        ))}
      </div>
    </div>
  );
}

export function MatchDialog({
  audience,
  opened,
  reads,
  name,
  about,
  who,
  published = null,
  sentBack = null,
  hrefFor,
  openLabel = published ? "View labelling" : "Open labelling",
  reportHref,
  operations,
  start,
  publishedActions,
  onPublished,
  onClose,
}: MatchDialogProps) {
  const router = useRouter();
  const sessionId = opened?.sessionId ?? null;
  const version = opened?.version ?? null;
  const [surface, setSurface] = useState<HTMLDivElement | null>(null);
  // Read before the card was pressed, as a rule: shown at once, and asked for
  // again behind it when it is no longer fresh.
  const [loaded, setLoaded] = useState<LabelMatchResult | null>(() =>
    opened ? reads.peek(opened) : null,
  );
  const [current, setCurrent] = useState(() =>
    opened ? reads.fresh(opened) : false,
  );
  const [details, setDetails] = useState(false);
  const [asking, setAsking] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Detail saves still running, each with the read that follows it.
  const [saves, setSaves] = useState(0);
  const onSaving = useCallback(
    (running: boolean) => setSaves((n) => n + (running ? 1 : -1)),
    [],
  );
  const { publish } = operations;

  // Only the newest read is kept: a save asks again while one may be running.
  const newest = useRef(0);
  const load = useCallback(
    async (again: boolean) => {
      if (!sessionId || version === null) return;
      const mine = (newest.current += 1);
      const result = await reads.read({ sessionId, version }, again);
      if (mine !== newest.current) return;
      setLoaded(result);
      setCurrent(true);
    },
    [reads, sessionId, version],
  );
  const reload = useCallback(() => load(true), [load]);
  useEffect(() => {
    if (sessionId && version !== null && !reads.fresh({ sessionId, version })) {
      void load(false);
    }
    return () => {
      newest.current += 1;
    };
  }, [load, reads, sessionId, version]);

  const match = loaded && "ok" in loaded ? loaded.match : null;
  const ready = match !== null && match.summary.fix === 0 && !sentBack;

  async function runPublish() {
    if (!sessionId || publishing) return;
    setPublishing(true);
    setError(null);
    const result = await publish(sessionId).catch(actionRejected);
    setPublishing(false);
    setAsking(false);
    if ("error" in result && typeof result.error === "string") {
      setError(result.error);
      return;
    }
    onPublished();
  }

  const publishButton = (
    <button
      type="button"
      data-match-publish=""
      // An older reading shows, but Publish waits for the new one, and for a
      // detail still being saved.
      disabled={!match || !current || saves > 0 || publishing}
      onClick={() => {
        setError(null);
        setAsking(true);
      }}
      className={advButton(ready ? "primary" : "outline", "sm")}
    >
      {sentBack && audience === "labeller" ? "Publish again" : "Publish"}
    </button>
  );
  const openButton = (
    <IntentLink
      href={hrefFor()}
      data-match-open=""
      className={advButton(ready ? "outline" : "primary", "sm")}
    >
      {openLabel}
    </IntentLink>
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !publishing) onClose();
      }}
    >
      <DialogContent
        ref={setSurface}
        hideCloseButton
        data-match-dialog={sessionId ?? ""}
        // On the panel itself: Radix's first pick is the small details link.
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
            <div className="flex min-w-0 flex-col gap-0.5">
              <DialogTitle className="truncate text-left text-[16px] text-[var(--ink-900)]">
                {name}
              </DialogTitle>
              <DialogDescription className="text-left text-[12px] tabular-nums">
                {about}
              </DialogDescription>
              {match ? (
                <button
                  type="button"
                  data-match-details-toggle=""
                  onClick={() => setDetails((shown) => !shown)}
                  className={cn(LINK, "mt-0.5 self-start text-[12px]")}
                >
                  {!details
                    ? "Match details"
                    : published
                      ? "What was published"
                      : "What is left"}
                </button>
              ) : sessionId ? (
                <span aria-hidden="true" className="mt-0.5 h-[18px]" />
              ) : null}
            </div>
            <ChromeTooltip label="Close">
              <DialogClose
                aria-label="Close"
                className="-mt-1 -mr-1.5 grid size-8 shrink-0 cursor-pointer place-items-center rounded-[var(--radius-button)] text-[var(--ink-600)] transition-colors outline-none hover:bg-[var(--surface-subtle)] focus-visible:shadow-[var(--focus-ring)]"
              >
                <X className="size-4" strokeWidth={1.6} aria-hidden="true" />
              </DialogClose>
            </ChromeTooltip>
          </div>

          {!sessionId ? (
            <div className="pb-3">
              <Says title="Not started">Nobody has opened this match yet.</Says>
            </div>
          ) : loaded === null ? (
            <Reading />
          ) : !match ? (
            <p role="alert" className="pb-3 text-[13px] text-[var(--ink-700)]">
              {"error" in loaded ? loaded.error : null}{" "}
              <button
                type="button"
                onClick={() => {
                  setLoaded(null);
                  void load(true);
                }}
                className={LINK}
              >
                Try again
              </button>
            </p>
          ) : details ? (
            <MatchDetails
              match={match}
              audience={audience}
              operations={operations}
              container={surface}
              onSaved={reload}
              onSaving={onSaving}
            />
          ) : (
            <>
              <Lead
                match={match}
                who={who}
                published={published}
                sentBack={sentBack}
              />
              <Rows
                summary={match.summary}
                published={published !== null}
                hrefFor={hrefFor}
              />
            </>
          )}
        </div>

        {error || start?.error ? (
          <p
            role="alert"
            className="px-6 pb-3 text-[12px] text-[var(--danger)]"
          >
            {error ?? start?.error}
          </p>
        ) : null}
        <div className="flex shrink-0 items-center justify-end gap-4 border-t border-[var(--border-card)] px-6 py-4">
          <div className="mr-auto flex items-center gap-5 text-[13px]">
            {published ? (
              <IntentLink href={hrefFor()} className={LINK}>
                {openLabel}
              </IntentLink>
            ) : null}
            {reportHref ? (
              <IntentLink href={reportHref} className={LINK}>
                Player report
              </IntentLink>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {published ? (
              publishedActions
            ) : start ? (
              <button
                type="button"
                data-match-start=""
                disabled={start.pending}
                aria-busy={start.pending}
                onClick={start.run}
                className={advButton("primary", "sm")}
              >
                {start.pending ? "Opening…" : "Open labelling"}
              </button>
            ) : ready ? (
              <>
                {openButton}
                {publishButton}
              </>
            ) : (
              <>
                {publishButton}
                {openButton}
              </>
            )}
          </div>
        </div>

        <LabelConfirmDialog
          confirm={
            asking && match
              ? {
                  kind: "complete-session",
                  unmarked: match.summary.unmarked,
                  warnings: match.summary.warnings,
                  ...(audience === "labeller"
                    ? { audience: "labeller" as const }
                    : {}),
                }
              : null
          }
          pending={publishing}
          onCancel={() => setAsking(false)}
          onConfirm={() => void runPublish()}
          onAlternative={() => router.push(hrefFor())}
        />
      </DialogContent>
    </Dialog>
  );
}
