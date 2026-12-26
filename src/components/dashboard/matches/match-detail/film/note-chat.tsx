"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowUp,
  ChevronDown,
  ChevronUp,
  MoreHorizontal,
  Trash2,
} from "lucide-react";

import type { NoteDelivery } from "@/lib/data/note-outbox";
import type { NoteReader } from "@/lib/data/playlist-notes";
import type { NoteAuthor } from "@/lib/data/point-notes";
import {
  firstNames,
  noteAgeShort,
  normalizeNoteBody,
} from "@/lib/data/point-notes-logic";
import { advButton } from "@/lib/ui/adv-button";
import { TEXT_ACTION_CLASS } from "@/lib/ui/text-action";
import { cn } from "@/lib/utils";
import {
  DESTRUCTIVE_ICON,
  DESTRUCTIVE_ROW,
  MENU_ROW_ICON,
} from "@/components/dashboard/matches/match-actions/menu-row-classes";
import {
  PendingBar,
  PendingRegion,
} from "@/components/dashboard/loading/pending";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { FloatMenu, FloatMenuItem } from "@/components/ui/float-menu";
import { PersonAvatar } from "@/components/ui/person-avatar";

import { SnugText } from "./snug-text";

/**
 * A point's notes as a chat.
 *
 * Every note is a grey bubble. Other people's are on the left, with their name
 * and its age once over a run of theirs and their picture beside the last of
 * it; the viewer's own are on the right with neither. A read-only page has no
 * viewer, so there everyone is on the left.
 *
 * What is under a note of the viewer's own, and only there: "Sent" for a
 * moment, "Try again" when it did not send, and the pictures of who has seen
 * their newest one.
 */
export interface ChatNote {
  id: string;
  authorId: string;
  body: string;
  createdAt: string;
  delivery?: NoteDelivery;
  /** Keeps the bubble in place when the database names the note. */
  clientKey?: string;
}

export interface NoteChatProps {
  status: "loading" | "ready" | "error";
  /** Oldest first. */
  notes: readonly ChatNote[];
  authors: ReadonlyMap<string, NoteAuthor>;
  viewerId: string | null;
  onRetry: () => void;
  onResend?: (note: ChatNote) => void;
  onDelete?: (note: ChatNote) => void;
  /** Program staff may delete anyone's; everyone else their own. */
  deletesAny?: boolean;
  /** Who has seen the viewer's newest note here. */
  readers?: readonly NoteReader[];
  /** Absent where nothing can be written: no field is drawn. */
  field?: NoteFieldProps;
}

export const NOTE_CHAT_COPY = {
  retry: "Try again",
  loadFailed: "Notes didn’t load.",
  sent: "Sent",
  send: "Send note",
  options: "Note options",
  delete: "Delete note",
  earlier: (n: number) => `${n} earlier ${n === 1 ? "note" : "notes"}`,
  hide: "Hide earlier notes",
} as const;

/** Notes shown before the line folds the earlier ones away. */
export const CHAT_TAIL = 3;

export function NoteChat({
  status,
  notes,
  authors,
  viewerId,
  onRetry,
  onResend,
  onDelete,
  deletesAny = false,
  readers = [],
  field,
}: NoteChatProps) {
  const [expanded, setExpanded] = useState(false);
  const earlier = Math.max(0, notes.length - CHAT_TAIL);
  const shown = expanded ? notes : notes.slice(earlier);
  const newestMine =
    viewerId === null
      ? null
      : (notes.findLast((n) => n.authorId === viewerId)?.id ?? null);

  // A chat opens on its newest note, from its first line: a long one still
  // reads from the top.
  const scroller = useRef<HTMLDivElement>(null);
  const settledFor = useRef<string | null>(null);
  const seen = readers.length > 0;
  useLayoutEffect(() => {
    const box = scroller.current;
    const newest = box?.querySelector<HTMLElement>("[data-note]:last-child");
    if (status === "loading" || !box || !newest) return;
    // The pictures of who has seen it come in a moment later and add a line:
    // a chat still at its foot stays there, one scrolled up stays put.
    const atFoot = box.scrollHeight - box.clientHeight - box.scrollTop < 28;
    if (settledFor.current === status && !atFoot) return;
    settledFor.current = status;
    box.scrollTop = newest.offsetTop - 8;
  }, [status, seen]);

  // The box itself can shrink under an open chat (the playlist's strip comes in
  // above the video): what was at the foot stays at the foot.
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    // Judged by the height before the resize: a scroll is reported late, and
    // by then the box may already be shorter.
    let height = box.clientHeight;
    const isAtFoot = () => box.scrollHeight - height - box.scrollTop < 2;
    let atFoot = isAtFoot();
    const onScroll = () => {
      atFoot = isAtFoot();
    };
    const resized = new ResizeObserver(() => {
      height = box.clientHeight;
      if (atFoot) box.scrollTop = box.scrollHeight;
    });
    box.addEventListener("scroll", onScroll, { passive: true });
    resized.observe(box);
    return () => {
      box.removeEventListener("scroll", onScroll);
      resized.disconnect();
    };
  }, []);

  // A note just written is always in view, however long the chat above it.
  const last = notes.at(-1);
  const justSent = last?.delivery === "sending" ? last.id : null;
  useEffect(() => {
    const box = scroller.current;
    if (justSent && box) box.scrollTop = box.scrollHeight;
  }, [justSent]);

  return (
    <>
      {/* Side by side the notes scroll between the card's header and its
          field; stacked, the card is as tall as they are. */}
      <div className="relative flex flex-1 flex-col @min-[720px]:min-h-24">
        <div
          ref={scroller}
          data-card-scroll=""
          // 4px wider than the card's column each side: the scroller clips,
          // and the edit box's ring is drawn outside it.
          className="flex flex-1 flex-col @min-[720px]:absolute @min-[720px]:-inset-x-1 @min-[720px]:inset-y-0 @min-[720px]:overflow-y-auto @min-[720px]:overscroll-contain @min-[720px]:px-1"
        >
          {status === "loading" ? (
            <PendingRegion
              label="notes"
              innerClassName="flex flex-col gap-2 pt-3.5"
            >
              {["w-[260px]", "w-[180px]"].map((width) => (
                <div key={width} className="flex items-end gap-2">
                  <PendingBar className="size-6 shrink-0 rounded-full" />
                  <PendingBar
                    className={cn(
                      "h-[34px] max-w-[60%] rounded-[var(--radius-card)]",
                      width,
                    )}
                  />
                </div>
              ))}
            </PendingRegion>
          ) : (
            <>
              {status === "error" && (
                <p className="flex items-center gap-2.5 pt-3.5 text-[12px] text-[var(--ink-600)]">
                  {NOTE_CHAT_COPY.loadFailed}
                  <button
                    type="button"
                    onClick={onRetry}
                    className={TEXT_ACTION_CLASS}
                  >
                    {NOTE_CHAT_COPY.retry}
                  </button>
                </p>
              )}
              {earlier > 0 && (
                <EarlierLine
                  open={expanded}
                  label={
                    expanded
                      ? NOTE_CHAT_COPY.hide
                      : NOTE_CHAT_COPY.earlier(earlier)
                  }
                  people={peopleOf(notes.slice(0, earlier), authors, viewerId)}
                  onToggle={() => setExpanded((on) => !on)}
                />
              )}
              <NoteBubbles
                notes={shown}
                // Where the notes already on screen begin, once older ones
                // have opened over them.
                arrivedFrom={expanded ? earlier : 0}
                authors={authors}
                viewerId={viewerId}
                className={earlier > 0 ? "pt-2" : "pt-3.5"}
                menuFor={(note, mine) =>
                  onDelete &&
                  (mine || deletesAny) &&
                  note.delivery !== "sending" ? (
                    <NoteMenu onDelete={() => onDelete(note)} />
                  ) : null
                }
                underFor={(note) => (
                  <UnderNote
                    note={note}
                    readers={note.id === newestMine ? readers : []}
                    onResend={onResend ? () => onResend(note) : undefined}
                  />
                )}
              />
            </>
          )}
        </div>
      </div>
      {field && <NoteField {...field} />}
    </>
  );
}

/** The people behind some notes, each once and never the viewer. */
function peopleOf(
  notes: readonly ChatNote[],
  authors: ReadonlyMap<string, NoteAuthor>,
  viewerId: string | null,
): NoteAuthor[] {
  const ids = new Set(notes.map((n) => n.authorId));
  if (viewerId) ids.delete(viewerId);
  return [...ids].flatMap((id) => authors.get(id) ?? []);
}

/** The chat's rows. The two callbacks are what the chat adds to each. */
function NoteBubbles({
  notes,
  arrivedFrom = 0,
  authors,
  viewerId,
  className,
  menuFor,
  underFor,
}: {
  notes: readonly ChatNote[];
  /** Rows before this one have just opened, and fade into place. */
  arrivedFrom?: number;
  authors: ReadonlyMap<string, NoteAuthor>;
  viewerId: string | null;
  className?: string;
  menuFor?: (note: ChatNote, mine: boolean) => ReactNode;
  underFor?: (note: ChatNote) => ReactNode;
}) {
  if (notes.length === 0) return null;
  return (
    <ul
      data-notes-list=""
      className={cn("flex flex-col gap-2 pb-1", className)}
    >
      {notes.map((note, i) => (
        <NoteRow
          key={note.clientKey ?? note.id}
          note={note}
          author={authors.get(note.authorId) ?? null}
          mine={viewerId !== null && note.authorId === viewerId}
          first={notes[i - 1]?.authorId !== note.authorId}
          last={notes[i + 1]?.authorId !== note.authorId}
          opened={i < arrivedFrom}
          menuFor={menuFor}
          underFor={underFor}
        />
      ))}
    </ul>
  );
}

function NoteRow({
  note,
  author,
  mine,
  first,
  last,
  opened,
  menuFor,
  underFor,
}: {
  note: ChatNote;
  author: NoteAuthor | null;
  mine: boolean;
  /** First and last of one person's run. */
  first: boolean;
  last: boolean;
  opened: boolean;
} & Pick<Parameters<typeof NoteBubbles>[0], "menuFor" | "underFor">) {
  // Only a note written here slides in, and only the once: a retry sends it
  // from where it stands.
  const [arriving] = useState(note.delivery === "sending");
  const bubble = (
    <div
      data-note-bubble=""
      className={cn(
        "w-fit max-w-[calc(100%-64px)] rounded-[var(--radius-card)] bg-[var(--ink-100)] px-3 py-[7px] text-[13px] leading-[1.5] break-words whitespace-pre-wrap",
        note.delivery === "failed"
          ? "text-[var(--ink-500)]"
          : "text-[var(--ink-900)]",
        mine
          ? "rounded-br-[var(--radius-cell)]"
          : last && "rounded-bl-[var(--radius-cell)]",
      )}
    >
      {mine && <span className="sr-only">You: </span>}
      <SnugText className="block max-w-full">{note.body}</SnugText>
    </div>
  );
  const menu = menuFor?.(note, mine);
  const under = underFor?.(note);

  return (
    <li
      data-note={mine ? "mine" : "theirs"}
      data-delivery={note.delivery}
      className={cn(
        "group/note flex flex-col",
        mine ? "items-end" : "items-start",
        !first && "-mt-1",
        arriving && "note-in",
        opened && "note-earlier-in",
      )}
    >
      {!mine && first && (
        <p className="mb-[3px] ml-11 text-[11px] leading-[15px] text-[var(--ink-600)]">
          {author?.name ?? "Teammate"} · {noteAgeShort(note.createdAt)}
        </p>
      )}
      <div
        className={cn(
          "flex w-full gap-2",
          mine ? "items-center justify-end" : "items-end",
        )}
      >
        {mine ? (
          <>
            {menu}
            {bubble}
          </>
        ) : (
          <>
            {last ? (
              <PersonAvatar
                initials={author?.initials ?? "?"}
                photoUrl={author?.avatarUrl ?? null}
                className="size-6 text-[9px]"
                eager
              />
            ) : (
              <span aria-hidden="true" className="w-6 shrink-0" />
            )}
            {bubble}
            {menu && <span className="self-center">{menu}</span>}
          </>
        )}
      </div>
      {mine ? under : under && <div className="ml-11">{under}</div>}
    </li>
  );
}

/** Under a note: how its sending went, and who has seen it. */
function UnderNote({
  note,
  readers,
  onResend,
}: {
  note: ChatNote;
  readers: readonly NoteReader[];
  onResend?: () => void;
}) {
  if (note.delivery === "failed")
    return (
      <button
        type="button"
        onClick={onResend}
        className={cn(
          TEXT_ACTION_CLASS,
          "note-word-in mt-1 mr-0.5 text-[11px]",
        )}
      >
        {NOTE_CHAT_COPY.retry}
      </button>
    );
  const sent = note.delivery === "sent";
  if (!sent && readers.length === 0) return null;
  return (
    <div className="mt-1 mr-0.5 flex h-4 items-center gap-2 text-[11px] leading-4 text-[var(--ink-600)]">
      {sent ? (
        <span role="status" className="note-word-in">
          {NOTE_CHAT_COPY.sent}
        </span>
      ) : (
        <SeenBy readers={readers} />
      )}
    </div>
  );
}

function SeenBy({ readers }: { readers: readonly NoteReader[] }) {
  const label = `Seen by ${firstNames(readers)}`;
  return (
    <ChromeTooltip label={label} side="right">
      <span
        role="img"
        aria-label={label}
        data-seen-by={readers.length}
        className="note-word-in flex"
      >
        <AvatarStack people={readers} />
      </span>
    </ChromeTooltip>
  );
}

/** Up to three people, overlapping, ringed in the card's white. */
function AvatarStack({ people }: { people: readonly NoteAuthor[] }) {
  return (
    <span className="flex" aria-hidden="true">
      {people.slice(0, 3).map((person, i) => (
        <PersonAvatar
          key={i}
          initials={person.initials}
          photoUrl={person.avatarUrl}
          className={cn(
            "size-4 text-[8px] ring-[1.5px] ring-[var(--surface-card)]",
            i > 0 && "ml-px",
          )}
          eager
        />
      ))}
    </span>
  );
}

function EarlierLine({
  open,
  label,
  people,
  onToggle,
}: {
  open: boolean;
  label: string;
  people: readonly NoteAuthor[];
  onToggle: () => void;
}) {
  const Chevron = open ? ChevronDown : ChevronUp;
  const rule = (
    <span
      aria-hidden="true"
      className="h-px flex-1 bg-[var(--border-hairline)]"
    />
  );
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      data-earlier-notes=""
      className="group/earlier mt-2 flex h-6 w-full shrink-0 cursor-pointer items-center gap-3 rounded-[var(--radius-button)] text-[11px] font-medium text-[var(--ink-700)] transition-colors duration-[var(--duration-hover)] hover:text-[var(--ink-900)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
    >
      {rule}
      <span className="flex items-center gap-2">
        {!open && people.length > 0 && <AvatarStack people={people} />}
        {label}
        <Chevron className="size-3" strokeWidth={1.5} aria-hidden="true" />
      </span>
      {rule}
    </button>
  );
}

function NoteMenu({ onDelete }: { onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <FloatMenu
      open={open}
      onOpenChange={setOpen}
      width={148}
      align="end"
      label={NOTE_CHAT_COPY.options}
      trigger={
        <button
          type="button"
          aria-label={NOTE_CHAT_COPY.options}
          aria-haspopup="menu"
          aria-expanded={open}
          className={cn(
            "inline-flex size-[26px] shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-button)] bg-[var(--surface-subtle)] text-[var(--ink-600)] opacity-0 transition-[opacity,color] duration-[var(--duration-hover)] group-focus-within/note:opacity-100 group-hover/note:opacity-100 hover:text-[var(--ink-900)] focus-visible:opacity-100 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none touch:hit-area touch:opacity-100",
            open && "opacity-100",
          )}
        >
          <MoreHorizontal
            className="size-3.5"
            strokeWidth={1.5}
            aria-hidden="true"
          />
        </button>
      }
    >
      <FloatMenuItem
        label={NOTE_CHAT_COPY.delete}
        icon={
          <Trash2
            className={cn(MENU_ROW_ICON, DESTRUCTIVE_ICON)}
            strokeWidth={1.5}
            aria-hidden="true"
          />
        }
        className={DESTRUCTIVE_ROW}
        onSelect={() => {
          setOpen(false);
          onDelete();
        }}
      />
    </FloatMenu>
  );
}

/** A textarea as tall as its words, up to `maxLines`. */
function useGrow(value: string, maxLines: number) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    // `scrollHeight` counts the padding; the height set here does not.
    const { paddingTop, paddingBottom } = getComputedStyle(el);
    const words =
      el.scrollHeight - parseFloat(paddingTop) - parseFloat(paddingBottom);
    el.style.height = `${Math.min(words, maxLines * 20)}px`;
  }, [value, maxLines]);
  return ref;
}

/** Enter sends and Shift+Enter breaks the line, never mid-composition. */
export function isSubmitKey(e: React.KeyboardEvent): boolean {
  return e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing;
}

/**
 * The arrow at a field's end, in every place words are written about a point,
 * a playlist or a match: Ask's own (`ask-composer.tsx`), a size down. It comes
 * with the first word, in room the field keeps for it, so nothing moves.
 */
export function SendButton({
  label,
  className,
  onClick,
}: {
  label: string;
  className?: string;
  /** Left out inside a form, which it submits. */
  onClick?: () => void;
}) {
  return (
    <ChromeTooltip label={label} shortcut="↵" side="top">
      <button
        type={onClick ? "button" : "submit"}
        aria-label={label}
        onClick={onClick}
        // The words keep the focus, for the next one.
        onMouseDown={(e) => e.preventDefault()}
        className={cn(
          advButton("primary", "sm"),
          "note-word-in size-7 px-0",
          className,
        )}
      >
        <ArrowUp aria-hidden="true" className="size-3.5" strokeWidth={1.5} />
      </button>
    </ChromeTooltip>
  );
}

interface NoteFieldProps {
  placeholder: string;
  maxLength: number;
  onSend: (body: string) => void;
}

/**
 * One line that grows with the words. Enter or the arrow sends, and the field
 * empties as it goes: the note itself is already in the chat.
 */
function NoteField({ placeholder, maxLength, onSend }: NoteFieldProps) {
  const [draft, setDraft] = useState("");
  const ref = useGrow(draft, 5);
  const ready = normalizeNoteBody(draft) !== null;
  const send = () => {
    if (!ready) return;
    onSend(draft);
    setDraft("");
    ref.current?.focus();
  };
  return (
    <form
      data-note-field=""
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      className="relative mt-3 flex min-h-10 shrink-0 items-end rounded-[var(--radius-element)] border border-[var(--border-field)] bg-[var(--surface-card)] pr-11 pl-3 transition-[border-color,box-shadow] duration-[var(--duration-hover)] focus-within:border-[var(--field-ring)] focus-within:shadow-[var(--focus-ring-field)]"
    >
      <textarea
        ref={ref}
        rows={1}
        // The bordered form is the field and draws the ring; without this the
        // global field ring draws a second one inside it.
        data-focus-ring="none"
        value={draft}
        maxLength={maxLength}
        placeholder={placeholder}
        aria-label={placeholder.replace(/…$/, "")}
        // The return key on a touch keyboard reads "send".
        enterKeyHint="send"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          // Space and the arrows drive the player everywhere else; in here
          // they are text.
          e.stopPropagation();
          if (isSubmitKey(e)) {
            e.preventDefault();
            send();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        className="my-[9px] h-5 min-w-0 flex-1 resize-none bg-transparent text-[13px] leading-5 text-[var(--ink-900)] outline-none placeholder:text-[var(--ink-600)]"
      />
      {ready && (
        <SendButton
          label={NOTE_CHAT_COPY.send}
          className="absolute right-[5px] bottom-[5px]"
        />
      )}
    </form>
  );
}
