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

import { isSubmitKey, SendButton } from "./note-chat";

export const MAIN_IDEA_COPY = {
  field: "Main idea",
  ask: "What is the main idea?",
  edit: "Edit",
  editLabel: "Edit the main idea",
  delete: "Delete",
  deleteLabel: "Delete the main idea",
  cancel: "Cancel",
  save: "Save",
  saveLabel: "Save the main idea",
  saved: "Saved",
  failed: "That didn’t save. Try again.",
  none: "Your coach hasn’t added a main idea yet.",
  noneHint: "When they do, you’ll read it here before you watch.",
  noneShared: "No main idea was added.",
} as const;

const QUIET_ACTION =
  "focus-room cursor-pointer text-[12px] font-medium text-[var(--ink-700)] transition-colors duration-[var(--duration-fast)] hover:text-[var(--ink-900)]";

const WORDS =
  "px-2.5 py-1 text-[13px] leading-[1.65] break-words whitespace-pre-wrap text-[var(--ink-900)]";

/** Words typed on a cover and not saved: still being written, or refused. */
export interface UnsavedIdea {
  words: string;
  failed: boolean;
}

/**
 * The empty field's words stand where a point's note field has them: 40px
 * tall, and 13px in, its padding and its border.
 */
const FRESH = "py-2.5 pr-[45px] pl-[13px] leading-5";

/**
 * A cover's main idea: one text for the whole playlist (`match_playlists.note`)
 * or the whole match (`match_main_ideas`), on the card itself under the picture
 * and name of who wrote it last. For staff an empty one is a point's note
 * field, in its place at the card's foot: it grows up with what they write, and
 * Enter or the arrow saves it;
 * Edit draws the field around the written words, which keep their places.
 * Everyone else reads it.
 *
 * What is typed and not yet saved belongs to the card (`unsaved`), not to this:
 * the cover goes the moment the film plays or another list opens, and the words
 * are there when it comes back.
 */
export function MainIdea({
  note,
  writerId,
  onSave,
  unsaved,
  onUnsaved,
}: {
  note: string | null;
  writerId: string | null;
  /** Saves the words as the viewer's, "" to delete. Null for who only reads. */
  onSave:
    | ((words: string, viewerId: string | null) => Promise<{ ok: boolean }>)
    | null;
  unsaved: UnsavedIdea | null;
  onUnsaved: (unsaved: UnsavedIdea | null) => void;
}) {
  const viewer = useOptionalWorkspace()?.viewer ?? null;
  const names = usePlaylistNotes();
  const loadPeople = names?.loadPeople;
  useEffect(() => loadPeople?.(), [loadPeople]);

  const [open, setOpen] = useState(false);
  /** What is being written, or null while the box is only read. */
  const draft = unsaved?.words ?? (open ? (note ?? "") : null);
  const failed = unsaved?.failed ?? false;
  const [saved, setSaved] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const savedTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(savedTimer.current), []);

  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const editing = draft !== null;
  const writable = onSave !== null && (editing || note === null);
  // Nothing written yet: a line that grows, not a field the size of the card.
  const fresh = writable && note === null;
  const ready = draft !== null && draft.trim() !== "";
  const underOpen = fresh ? failed : editing;

  function edit(words: string, refused = false) {
    // The field is there before the caret is put in it. A frame later the
    // caret would jump under a key already pressed.
    flushSync(() => {
      setOpen(true);
      if (refused) onUnsaved({ words, failed: true });
      setSaved(false);
    });
    field.current?.focus();
    field.current?.setSelectionRange(words.length, words.length);
  }

  /** Puts the field away, and what was typed in it. */
  function close() {
    setOpen(false);
    onUnsaved(null);
  }

  function stop() {
    close();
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
          close();
      }}
      className="relative mt-3.5 flex min-h-[132px] flex-1 flex-col outline-none"
    >
      {(signed || (note !== null && onSave)) && (
        // With nobody to name, Edit stands beside the words' first line.
        <div
          className={cn(
            "flex h-6 shrink-0 items-center gap-3 text-[12px]",
            !signed && "relative z-10 -mb-6 self-end",
          )}
        >
          {signed && (
            <div
              data-main-idea-by=""
              className="note-word-in flex min-w-0 items-center gap-5 font-medium text-[var(--ink-900)]"
            >
              {writer ? (
                <>
                  <PersonAvatar
                    initials={writer.initials}
                    photoUrl={writer.avatarUrl}
                    className="size-6 text-[9px]"
                    eager
                  />
                  <span className="min-w-0 truncate">{writer.name}</span>
                </>
              ) : (
                <PendingRegion
                  label="who wrote this"
                  innerClassName="flex items-center gap-5"
                >
                  <PendingBar className="size-6 rounded-full" />
                  <PendingBar className="h-2.5 w-20" />
                </PendingRegion>
              )}
            </div>
          )}
          {!editing && note !== null && onSave && (
            <div
              data-main-idea-foot=""
              className="note-word-in ml-auto flex shrink-0 items-center gap-3"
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
          )}
        </div>
      )}

      {/* Read and written in one place: the words measure the field, and the
          field lies exactly over them, so nothing moves between the two. Its
          edge stands 10px outside the words, which start under the title.
          The growing line is laid over the card, so a long one scrolls in it
          rather than stretching it. */}
      <div
        className={
          fresh
            ? "flex min-h-0 flex-1 flex-col justify-end @min-[720px]:absolute @min-[720px]:inset-0"
            : "contents"
        }
      >
        <div
          className={cn(
            "relative rounded-[var(--radius-element)] transition-shadow duration-[var(--duration-hover)] ease-[var(--ease-primary)]",
            fresh ? "flex min-h-0 flex-col" : "flex-1",
            signed ? "ml-[34px]" : !fresh && "-ml-2.5",
            editing
              ? "shadow-[var(--focus-ring-field)]"
              : writable && "shadow-[inset_0_0_0_1px_var(--border-field)]",
            writable && "cursor-text",
          )}
        >
          <div
            data-main-idea-scroll=""
            onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}
            // Lines fade where they pass the card's edges. The space under the
            // last one clears the fade; a field being typed in has neither.
            style={
              {
                "--fade-top": scrolled ? "16px" : "0px",
                "--fade-bottom": writable ? "0px" : "20px",
              } as CSSProperties
            }
            className={cn(
              "@min-[720px]:overflow-y-auto @min-[720px]:overscroll-contain @min-[720px]:[mask-image:linear-gradient(to_bottom,transparent,black_var(--fade-top),black_calc(100%-var(--fade-bottom)),transparent)]",
              fresh ? "min-h-0" : "@min-[720px]:absolute @min-[720px]:inset-0",
            )}
          >
            <div
              className={cn(
                "relative min-h-full",
                note !== null && !editing && "@min-[720px]:pb-5",
              )}
            >
              {writable ? (
                <>
                  <p
                    aria-hidden="true"
                    className={cn(WORDS, fresh && FRESH, "invisible")}
                  >
                    {draft}{" "}
                  </p>
                  <textarea
                    ref={field}
                    value={draft ?? ""}
                    maxLength={PLAYLIST_NOTE_MAX_LENGTH}
                    aria-label={MAIN_IDEA_COPY.field}
                    placeholder={MAIN_IDEA_COPY.ask}
                    data-focus-ring="none"
                    onFocus={() => setOpen(true)}
                    onChange={(e) =>
                      onUnsaved({ words: e.target.value, failed })
                    }
                    onKeyDown={(e) => {
                      // Space and the arrows drive the player everywhere else.
                      e.stopPropagation();
                      if (isSubmitKey(e)) {
                        e.preventDefault();
                        if (ready) void write(draft);
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        // As a point's note: let go of, and the words stay.
                        if (fresh) e.currentTarget.blur();
                        else stop();
                      }
                    }}
                    className={cn(
                      WORDS,
                      fresh && FRESH,
                      "absolute inset-0 block size-full resize-none overflow-hidden bg-transparent outline-none placeholder:text-[var(--ink-600)]",
                    )}
                  />
                </>
              ) : note !== null ? (
                <p className={cn(WORDS, !signed && onSave && "pr-14")}>
                  {note}
                </p>
              ) : names ? (
                <>
                  <p className={cn(WORDS, "pb-0")}>{MAIN_IDEA_COPY.none}</p>
                  <p className="px-2.5 text-[12px] leading-[18px] text-[var(--ink-600)]">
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
          {fresh && ready && (
            <SendButton
              label={MAIN_IDEA_COPY.saveLabel}
              className="absolute right-1.5 bottom-1.5"
              onClick={() => void write(draft)}
            />
          )}
        </div>

        {/* What stands under the field: the actions of words already written,
            or that new ones did not save. It opens and shuts in place, so the
            field glides rather than jumps. */}
        {onSave && (
          <div
            data-main-idea-actions=""
            data-open={underOpen || undefined}
            inert={!underOpen}
            aria-hidden={underOpen ? undefined : true}
            className="inline-reveal shrink-0"
          >
            <div className="min-h-0 overflow-clip [overflow-clip-margin:4px]">
              <div
                className={cn(
                  "flex items-center gap-4 pt-2",
                  signed && "ml-[34px]",
                )}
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
                {!fresh && (
                  <>
                    <button
                      type="button"
                      onClick={stop}
                      className={QUIET_ACTION}
                    >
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
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
