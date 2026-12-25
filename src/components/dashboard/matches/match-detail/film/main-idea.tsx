"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { flushSync } from "react-dom";

import { PLAYLIST_NOTE_MAX_LENGTH } from "@/lib/data/match-playlists-logic";
import { SENT_FOR_MS } from "@/lib/data/note-outbox";
import { advButton } from "@/lib/ui/adv-button";
import { TEXT_ACTION_CLASS } from "@/lib/ui/text-action";
import { cn } from "@/lib/utils";
import {
  PendingBar,
  PendingRegion,
} from "@/components/dashboard/loading/pending";
import { usePlaylistNotes } from "@/components/dashboard/matches/playlist-notes-context";
import { useOptionalWorkspace } from "@/components/dashboard/workspace-provider";
import { PersonAvatar } from "@/components/ui/person-avatar";

import { isSubmitKey } from "./note-chat";

export const MAIN_IDEA_COPY = {
  field: "Main idea",
  ask: "What is the main idea?",
  edit: "Edit",
  editLabel: "Edit the main idea",
  delete: "Delete",
  deleteLabel: "Delete the main idea",
  cancel: "Cancel",
  save: "Save",
  saved: "Saved",
  failed: "That didn’t save. Try again.",
  none: "Your coach hasn’t added a main idea yet.",
  noneHint: "When they do, you’ll read it here before you watch.",
  noneShared: "No main idea was added.",
} as const;

const QUIET_ACTION =
  "focus-room cursor-pointer text-[12px] font-medium text-[var(--ink-700)] transition-colors duration-[var(--duration-fast)] hover:text-[var(--ink-900)]";

const WORDS =
  "text-[14px] leading-[23px] break-words whitespace-pre-wrap text-[var(--ink-900)]";

/**
 * A cover's main idea: one text for the whole playlist (`match_playlists.note`)
 * or the whole match (`match_main_ideas`), in a grey box that fills the cover,
 * under the picture and name of who wrote it last. For staff an empty box is a
 * field; Edit turns a written one white and keeps its size and its words'
 * places. Everyone else reads it.
 */
export function MainIdea({
  note,
  writerId,
  onSave,
}: {
  note: string | null;
  writerId: string | null;
  /** Saves the words as the viewer's, "" to delete. Null for who only reads. */
  onSave:
    | ((words: string, viewerId: string | null) => Promise<{ ok: boolean }>)
    | null;
}) {
  const viewer = useOptionalWorkspace()?.viewer ?? null;
  const names = usePlaylistNotes();
  const loadPeople = names?.loadPeople;
  useEffect(() => loadPeople?.(), [loadPeople]);

  /** What is being written, or null while the box is only read. */
  const [draft, setDraft] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const savedTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(savedTimer.current), []);

  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const editing = draft !== null;
  const writable = onSave !== null && (editing || note === null);
  const ready = draft !== null && draft.trim() !== "";

  function edit(words: string, refused = false) {
    // The field is there before the caret is put in it. A frame later the
    // caret would jump under a key already pressed.
    flushSync(() => {
      setDraft(words);
      setFailed(refused);
      setSaved(false);
    });
    field.current?.focus();
    field.current?.setSelectionRange(words.length, words.length);
  }

  function stop() {
    setDraft(null);
    setFailed(false);
    // The field goes, or lets go: the next Tab starts from the box.
    box.current?.focus({ preventScroll: true });
  }

  async function write(words: string) {
    if (!onSave) return;
    stop();
    if (words.trim() === (note ?? "")) return;
    const result = await onSave(words, viewer?.id ?? null);
    if (!result.ok) return edit(words || (note ?? ""), true);
    if (words === "") return;
    setSaved(true);
    window.clearTimeout(savedTimer.current);
    savedTimer.current = window.setTimeout(() => setSaved(false), SENT_FOR_MS);
  }

  const writer =
    viewer && writerId === viewer.id
      ? viewer
      : ((writerId && names?.people.get(writerId)) ?? null);
  // A share link names nobody, and a name that did not load leaves no gap.
  const signed =
    note !== null && names && (writer !== null || names.status === "loading");

  return (
    <div
      ref={box}
      tabIndex={-1}
      data-main-idea={editing ? "editing" : note === null ? "empty" : "written"}
      data-focus-ring="none"
      onClick={(e) => {
        if (writable && !(e.target as Element).closest("button"))
          field.current?.focus();
      }}
      onBlur={(e) => {
        // Left with nothing written: the box goes back to its question.
        if (
          note === null &&
          draft === "" &&
          !e.currentTarget.contains(e.relatedTarget)
        )
          setDraft(null);
      }}
      className={cn(
        "mt-4 flex min-h-[150px] flex-1 flex-col rounded-[var(--radius-element)] px-4 pt-3 pb-2.5 transition-[background-color,box-shadow] duration-[var(--duration-hover)] ease-[var(--ease-primary)] outline-none",
        editing
          ? "bg-[var(--surface-card)] shadow-[var(--focus-ring-field)]"
          : writable
            ? "bg-[var(--surface-card)] shadow-[inset_0_0_0_1px_var(--border-field)]"
            : "bg-[var(--surface-subtle)]",
        writable && "cursor-text",
      )}
    >
      {signed && (
        <div
          data-main-idea-by=""
          className="note-word-in flex h-6 shrink-0 items-center gap-2.5 text-[12px] font-medium text-[var(--ink-900)]"
        >
          {writer ? (
            <>
              <PersonAvatar
                initials={writer.initials}
                photoUrl={writer.avatarUrl}
                className={cn(
                  "size-6 text-[9px]",
                  !editing && "bg-[var(--surface-card)]",
                )}
                eager
              />
              <span className="min-w-0 truncate">{writer.name}</span>
            </>
          ) : (
            <PendingRegion
              label="who wrote this"
              innerClassName="flex items-center gap-2.5"
            >
              <PendingBar className="size-6 rounded-full" />
              <PendingBar className="h-2.5 w-20" />
            </PendingRegion>
          )}
        </div>
      )}

      {/* Read and written in one place: the words measure the box, and the
          field lies exactly over them, so nothing moves between the two. */}
      <div className={cn("relative flex-1", signed && "ml-[34px]")}>
        <div
          data-main-idea-scroll=""
          onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}
          // Lines fade where they pass the box's edges. The space under the
          // last one clears the fade; a field being typed in has neither.
          style={
            {
              "--fade-top": scrolled ? "16px" : "0px",
              "--fade-bottom": editing ? "0px" : "24px",
            } as CSSProperties
          }
          className="@min-[720px]:absolute @min-[720px]:inset-0 @min-[720px]:overflow-y-auto @min-[720px]:overscroll-contain @min-[720px]:[mask-image:linear-gradient(to_bottom,transparent,black_var(--fade-top),black_calc(100%-var(--fade-bottom)),transparent)]"
        >
          <div
            className={cn(
              "relative min-h-full",
              note !== null && !editing && "@min-[720px]:pb-6",
            )}
          >
            {writable ? (
              <>
                <p aria-hidden="true" className={cn(WORDS, "invisible")}>
                  {draft}{" "}
                </p>
                <textarea
                  ref={field}
                  value={draft ?? ""}
                  maxLength={PLAYLIST_NOTE_MAX_LENGTH}
                  aria-label={MAIN_IDEA_COPY.field}
                  placeholder={MAIN_IDEA_COPY.ask}
                  data-focus-ring="none"
                  onFocus={() => setDraft((words) => words ?? "")}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    // Space and the arrows drive the player everywhere else.
                    e.stopPropagation();
                    if (isSubmitKey(e)) {
                      e.preventDefault();
                      if (ready) void write(draft);
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      stop();
                    }
                  }}
                  className={cn(
                    WORDS,
                    "absolute inset-0 block size-full resize-none overflow-hidden bg-transparent outline-none placeholder:text-[var(--ink-600)]",
                  )}
                />
              </>
            ) : note !== null ? (
              <p className={WORDS}>{note}</p>
            ) : names ? (
              <>
                <p className={WORDS}>{MAIN_IDEA_COPY.none}</p>
                <p className="mt-0.5 text-[12px] leading-[18px] text-[var(--ink-600)]">
                  {MAIN_IDEA_COPY.noneHint}
                </p>
              </>
            ) : (
              <p className={cn(WORDS, "text-[var(--ink-600)]")}>
                {MAIN_IDEA_COPY.noneShared}
              </p>
            )}
          </div>
        </div>
      </div>

      {editing ? (
        <div
          key="writing"
          className="note-word-in mt-2 flex min-h-7 shrink-0 items-center gap-4"
        >
          {note !== null && (
            <button
              type="button"
              aria-label={MAIN_IDEA_COPY.deleteLabel}
              onClick={() => void write("")}
              className={QUIET_ACTION}
            >
              {MAIN_IDEA_COPY.delete}
            </button>
          )}
          <span
            role="alert"
            className="min-w-0 flex-1 text-right text-[11px] text-[var(--danger-text)]"
          >
            {failed ? MAIN_IDEA_COPY.failed : null}
          </span>
          <button type="button" onClick={stop} className={QUIET_ACTION}>
            {MAIN_IDEA_COPY.cancel}
          </button>
          <button
            type="button"
            disabled={!ready}
            onClick={() => {
              if (draft !== null) void write(draft);
            }}
            className={cn(advButton("primary", "sm"), "h-7")}
          >
            {MAIN_IDEA_COPY.save}
          </button>
        </div>
      ) : (
        note !== null &&
        onSave && (
          <div
            key="written"
            data-main-idea-foot=""
            className="note-word-in mt-2 flex min-h-7 shrink-0 items-center justify-end gap-3 text-[12px] leading-[18px]"
          >
            {saved && (
              <span
                role="status"
                className="note-word-in text-[var(--ink-600)]"
              >
                {MAIN_IDEA_COPY.saved}
              </span>
            )}
            <button
              type="button"
              aria-label={MAIN_IDEA_COPY.editLabel}
              onClick={() => edit(note)}
              className={TEXT_ACTION_CLASS}
            >
              {MAIN_IDEA_COPY.edit}
            </button>
          </div>
        )
      )}
    </div>
  );
}
