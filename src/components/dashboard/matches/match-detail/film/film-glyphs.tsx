import type { ReactNode } from "react";

import { SlashMark } from "@/components/dashboard/matches/match-detail/slash-mark";

/**
 * What a control over the film answers the pointer with: the box every other
 * icon button on the site has, in white. It is drawn round the icon, so the
 * bar keeps its spacing, and the icon itself never changes: fading it on hover
 * had the browser redraw it, which moved it and made its lines look heavier.
 * An open menu holds its trigger's box.
 */
export const FILM_CONTROL_HOVER =
  "relative isolate before:pointer-events-none before:absolute before:-inset-1.5 before:-z-10 before:rounded-[var(--radius-element)] before:transition-colors before:duration-[var(--duration-hover)] hover:before:bg-white/[0.16] data-[state=open]:before:bg-white/[0.16]";

/** A tooltip's usual 6px, from the box rather than the icon inside it. */
export const FILM_TIP_OFFSET = 12;

/**
 * The film controls' on and off icons, in the tab's player and the room's bar.
 * Every one says off the same way, by the slash `SlashMark` draws across it.
 * The shapes are Lucide's (`timer`, `repeat`, `volume-2`,
 * `message-square-text`), whose own off variants are other drawings, or
 * missing. The court is our own.
 */
function FilmGlyph({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <SlashMark on={on} strokeWidth={1.6} gap={4.4} className="size-full">
      {children}
    </SlashMark>
  );
}

export function SkipDeadGlyph({ on }: { on: boolean }) {
  return (
    <FilmGlyph on={on}>
      <path d="M10 2h4" />
      <path d="m12 14 3-3" />
      <circle cx="12" cy="14" r="8" />
    </FilmGlyph>
  );
}

export function LoopGlyph({ on }: { on: boolean }) {
  return (
    <FilmGlyph on={on}>
      <path d="m17 2 4 4-4 4" />
      <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
      <path d="m7 22-4-4 4-4" />
      <path d="M21 13v1a4 4 0 0 1-4 4H3" />
    </FilmGlyph>
  );
}

export function SoundGlyph({ on }: { on: boolean }) {
  return (
    <FilmGlyph on={on}>
      <path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z" />
      <path d="M16 9a5 5 0 0 1 0 6" />
      <path d="M19.364 18.364a9 9 0 0 0 0-12.728" />
    </FilmGlyph>
  );
}

/**
 * The court beside a match's surface (`public/icons/tennis-court-icon.svg`),
 * drawn here so that it takes the bar's ink and the slash. It is a filled shape
 * on a 16px grid; the thin stroke brings its lines nearer the others' weight.
 */
export function CourtGlyph({ on }: { on: boolean }) {
  return (
    <FilmGlyph on={on}>
      <path
        transform="scale(1.5)"
        fill="currentColor"
        strokeWidth={0.22}
        d="M3.77492 1.71875L2.7368 6.21875H3.31555L4.22492 2.28125H4.79367L4.14992 6.21875H4.7218L5.03742 4.28125H7.71867V6.21875H8.28117V4.28125H10.9624L11.278 6.21875H11.8499L11.2062 2.28125H11.7749L12.6843 6.21875H13.2624L12.2249 1.71875H3.77492ZM5.36555 2.28125H10.6343L10.8718 3.71875H5.12805L5.36555 2.28125ZM2.28117 6.78125V7.71875H13.7187V6.78125H2.28117ZM2.26117 8.28125L0.646484 15.2813H15.353L13.7374 8.28125H13.1593L14.6468 14.7188H13.2405L12.1874 8.28125H11.6155L12.0593 11H8.28117V8.28125H7.71867V11H3.94055L4.3843 8.28125H3.81242L2.76086 14.7188H1.35336L2.83961 8.28125H2.26117ZM3.8468 11.5625H12.153L12.6687 14.7188H3.33117L3.8468 11.5625Z"
      />
    </FilmGlyph>
  );
}

export function NotesGlyph({ on }: { on: boolean }) {
  return (
    <FilmGlyph on={on}>
      <path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z" />
      <path d="M7 8.5h10M7 13.5h6" />
    </FilmGlyph>
  );
}
