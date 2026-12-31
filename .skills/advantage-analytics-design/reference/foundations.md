# Foundations — Type, Color, Spacing, Radius, Shadow, Motion, Layout

> Part of the Advantage Analytics design system. Read
> `.skills/advantage-analytics-design/SKILL.md` first — it carries the Banned
> list, the precedence rule and the routing table into this directory.

## Typography

**Fonts**: Inter carries everything. Weights: 300 (light), 400 (normal), 500 (medium), 600 (semibold), 700 (bold — scores only). **Roboto Mono** (400–700) is the second face, for **machine values only** — timestamps, quota readouts, job ids. Never stats, never prose. Both load via `next/font`; the `font-mono` utility resolves to Roboto Mono.

### Type Scale

| Token         | Size                                                                           | Weight | Use                                                 |
| ------------- | ------------------------------------------------------------------------------ | ------ | --------------------------------------------------- |
| heading-xl    | `text-[30px] font-light tracking-[-0.6px] leading-[36px]`                      | 300    | Page greeting/hero                                  |
| heading-lg    | `text-[28px] font-light tracking-[-0.5px]`                                     | 300    | KPI values, large numbers                           |
| title-lg      | `text-[24px] font-light tracking-[-0.4px] leading-[1.2]`                       | 300    | Page/section titles (`.text-title-lg`)              |
| heading-md    | `text-[16px] font-normal tracking-[-0.4px]`                                    | 400    | Event/tournament names                              |
| body-lg       | `text-[14px] font-normal`                                                      | 400    | Match opponent names, primary body                  |
| body          | `text-[13px]`                                                                  | 400    | Standard body text, nav items                       |
| body-sm       | `text-[12px] font-normal`                                                      | 400    | Descriptions, activity messages                     |
| label-lg      | `text-[11px] font-semibold`                                                    | 600    | Stat values, emphasis labels                        |
| label         | `.eyebrow` — 10px · uppercase · `tracking-[1.5px]` · ink-400                   | 400    | Section headers, card headers, KPI labels           |
| label-sm      | `text-[9px] font-normal`                                                       | 400    | Metadata labels                                     |
| label-xs      | `.eyebrow-sm` — 9px · uppercase · `tracking-[1.5px]` · ink-400                 | 400    | Table column headers, in-table group dividers       |
| field caption | `text-[11px] text-[var(--ink-600)]` (`SettingsField`)                          | 400    | Form field labels — sentence case, never an eyebrow |
| heading-score | `.text-score` — `text-[40px] font-light tracking-[-1px]`                       | 300    | Match result scores (match detail page)             |
| heading-brand | `.text-brand-hero` — `text-[56px] font-light tracking-[-1.5px] leading-[1.02]` | 300    | Brand panel hero heading (auth pages only)          |
| caption       | `text-[8px] font-medium`                                                       | 500    | Chart labels, minimal text                          |

### Line Heights

- `leading-[36px]` — Hero headings
- `leading-[24px]` — Subheadings
- `leading-[1.65]` — AI insight / long-form text
- `leading-[1.6]` — Empty state text
- `leading-[1.5]` — Activity messages
- `leading-[1.1]` — Stat values, tight numbers
- `leading-[1.05]` — Brand heading (auth only)
- `leading-none` — Compact inline text

### Letter Spacing

- `tracking-[-1px]` — Brand heading, large scores (tightest)
- `tracking-[-0.6px]` — Hero headings (tight)
- `tracking-[-0.5px]` — Large numbers
- `tracking-[-0.4px]` — Medium headings
- `tracking-[0.3px]` — Score text
- `tracking-[0.5px]` — Button text (CTA buttons)
- `tracking-[1px]` — Legend labels, compact uppercase
- `tracking-[1.5px]` — Button text (uppercase); **every eyebrow** (`.eyebrow`, `.eyebrow-sm`)
- `tracking-[1.6px]` — Performance rating labels
- ~~`tracking-[2.5px]` — Section headers (uppercase)~~ — retired 2026-10-02: eyebrows moved to 400 · 1.5px

**Eyebrows (2026-10-02).** One uppercase label style, two sizes, both classes in
`typography.css`: `.eyebrow` (10px) for card/section titles, kickers and KPI
labels; `.eyebrow-sm` (9px) for table column headers and in-table group
dividers. Weight 400, `1.5px` tracking, `ink-400`. Never hand-roll an
`uppercase tracking-[…]` label — a copy does not restyle when the class does,
which is how the app drifted to five trackings (2.5 / 1.8 / 1.6 / 1.5 / 1.4px).
Form field labels are not eyebrows: they are the `SettingsField` caption
(11px · 400 · ink-600 · sentence case), on auth forms too. A control nested in
an eyebrow (roster "Set lineup") sets `font-sans tracking-normal normal-case`
itself so it never inherits the label. Out of the eyebrow system on purpose:
the Beta/Pilot badge, calendar weekday headers, and the film room's mono
machine labels ("Set 1 · Game 4").

### Number Styling

Use `tabular-nums` for all numeric data (stats, scores, percentages) to ensure alignment.

---

## Colors

Auth pages style from CSS variables; dashboard pages use Tailwind utilities
directly. The tokens are the same either way — this is about which surface you
are on, not two palettes.

### Text Colors

| Token              | Value                   | Use                                                                                            |
| ------------------ | ----------------------- | ---------------------------------------------------------------------------------------------- |
| text-primary       | `text-[#0D0D0D]`        | Headings, emphasis, primary content                                                            |
| text-primary-alt   | `text-[#1D1D1F]`        | Dialog titles                                                                                  |
| text-secondary     | `text-[#525252]`        | Descriptions, secondary content                                                                |
| text-tertiary      | `--ink-600` (`#71717A`) | The lightest grey a reader may be asked to read: metadata, timestamps, captions, losing scores |
| text-muted         | `--ink-500` (`#888888`) | Icons and decoration only. 3.54:1, so never a word that is read                                |
| text-label         | `--ink-400` (`#AAAAAA`) | Eyebrows, placeholders, the em dash, resting icons                                             |
| text-disabled      | `text-[#CCCCCC]`        | Dividers, minimal text                                                                         |
| text-accent        | `text-[#3B82F6]`        | Links, active nav, primary actions — the ONLY resting blue for a word                          |
| text-accent-hover  | `text-[#2563EB]`        | Hover state for accent text, and nothing else                                                  |
| text-success       | `text-[#5DB955]`        | Wins, positive changes                                                                         |
| text-error         | `text-[#E51837]`        | Losses, negative changes                                                                       |
| text-inverse       | `text-white`            | Text on dark backgrounds                                                                       |
| text-muted-alt     | `text-[#71717A]`        | Tertiary metadata, match detail timestamps                                                     |
| text-muted-dim     | `text-[#777777]`        | KPI change labels                                                                              |
| text-inverse-muted | `text-white/50`         | Muted text on dark backgrounds                                                                 |

> **A grey that is read is `--ink-600` or darker** (2026-11-30). 600 is 4.83:1;
> 500 is 3.54:1 and 400 is 2.32:1. 500 and 400 are for icons, placeholders,
> the em dash and the two eyebrow classes, which keep 400 by decision.
> `.text-micro` is 600. Form errors keep `--error` (3.41:1), also by decision.
>
> **On a dark ground there are three text steps**: `--on-dark-strong` (90%,
> titles and controls), `--on-dark` (64%, body) and `--on-dark-muted` (50%,
> labels and disabled). Plain `text-white` is the fourth and means full
> strength. Never on the brand gradient, where white under 80% is not legible.
>
> **A blue word rests on `--blue` and hovers to `--blue-hover`.** Same pair
> as a filled button, so a link and a button read as one accent. Never a
> darker blue at rest: `--blue-text` (#2563EB as a resting colour, added for
> WCAG AA at 11px) was retired on 2026-09-03 at the design owner's call —
> two blues side by side read as a second, off tone. It survives only as an
> alias of `--blue`; write `text-[var(--blue)]`. And never ink on hover: a
> blue word that turns black on hover stops being the accent the moment you
> reach for it. The pattern, in full:
>
> ```
> TEXT_ACTION_CLASS        // an action: 12px medium, ring with room
> TEXT_ACTION_BOXED_CLASS  // the same, in a chip with its own padding
> TEXT_LINK_CLASS          // inside a sentence: the sentence's size
> // all three from lib/ui/text-action.ts; never restate the classes
> ```
>
> Grey text that hovers to blue (filter chips) is a different thing and stays.

### Background Colors

| Token           | Value                         | Use                                     |
| --------------- | ----------------------------- | --------------------------------------- |
| bg-surface      | `bg-white`                    | Cards, panels, modals                   |
| bg-page         | `bg-[#FAFAFA]`                | Page background, subtle hover           |
| bg-subtle       | `bg-[#F5F5F5]`                | Hover states, icon containers           |
| bg-muted        | `bg-[#F2F2F2]`                | Empty heatmap cells                     |
| bg-skeleton     | `bg-[#F0F0F0]`                | Loading skeleton states                 |
| bg-field        | `bg-[#F7F7F7]`                | Disabled fields                         |
| bg-accent       | `bg-[#3B82F6]`                | Primary buttons, active indicators      |
| bg-accent-hover | `bg-[#2563EB]`                | Primary button hover                    |
| bg-accent-tint  | `bg-[#EBF2FD]`                | Active nav item background              |
| bg-accent-soft  | `bg-[#EFF4FF]`                | Serve court background                  |
| bg-dark         | `bg-[#0D0D0D]`                | Dark surfaces (processing notification) |
| bg-success-tint | `bg-[rgba(115,230,104,0.15)]` | Win badge background                    |
| bg-error-tint   | `bg-[rgba(229,24,55,0.15)]`   | Loss badge background                   |
| bg-success-soft | `bg-[rgba(93,185,85,0.06)]`   | Subtle win background tint              |
| bg-error-soft   | `bg-[rgba(229,24,55,0.06)]`   | Subtle loss background tint             |
| bg-accent-15    | `rgba(59,130,246,0.15)`       | Blue tint backgrounds                   |

**Surfaces.** The dashboard is white end to end (`--surface-card`) — Design
Principles §6. What separates a card from the page it sits on is the
`--border-card` hairline plus `--shadow-card`, so **neither is optional**: drop
the border and the card stops existing. `--surface-page` is for the surfaces
outside the dashboard (auth, admin, claim) and for wells inset _within_ a card
— a drop zone, a note strip — where it reads as recessed rather than as a
page. No imagery, textures or patterns; the only gradients are
the auth mesh and the sparkline's area fill (stroke colour 18%→0, chart-only).

### Border Colors

| Token         | Value                        | Use                     |
| ------------- | ---------------------------- | ----------------------- |
| border-subtle | `border-[#F3F3F3]`           | Card borders, dividers  |
| border-medium | `border-[#E5E5EA]`           | Dropdown/modal borders  |
| border-scroll | `border-[#EBEBEB]`           | Header scroll indicator |
| border-field  | `--border-field` (`#E5E5EA`) | Button/input borders    |

### Heatmap Gradient

- 0 matches: `bg-[#F2F2F2]`
- 1 match: `bg-[#B8D4F9]`
- 2 matches: `bg-[#6AABFF]`
- 3+ matches: `bg-[#3B82F6]`

### Court Visualization Colors

- Every colour on a shot chart comes from
  `src/components/dashboard/matches/match-detail/shots/court-colors.ts`.
- Court: blue `#6092CE` on green `#86AC91`, white lines, words and markers,
  whichever chart is drawn on it. No white or grey court.
- Zones: navy `#1F4688`, stronger where more shots went. No number is
  printed in one: pointing at it says its count and points won. Zones are
  parted by dashed white lines; a solid line is always the court's own.
- Unforced errors has no zones: always dots, or the heat map.
- Heat map: green where the player won more, red where they lost more, grey
  where it was even, in five clear steps. No hexagons, no soft gradient.
- Dots: green won, red lost, grey `#C9CBCE` for any ball out or in the net.
- First serve dot: `rgba(59,130,246,0.5)`
- Second serve dot: `rgba(129,140,248,0.5)` — **retired (v3).** Second
  serves wear `--viz-you-mid` (`#60A5FA`) everywhere, matching the you/opp
  role-based palette instead of a one-off violet. Done; every file that carried the
  old value has been deleted. See
  "Match Detail Colors" below.

### Match Detail Colors

Match detail and video sections use additional colors for multi-player differentiation and status:

| Token             | Value                  | Use                                                                        |
| ----------------- | ---------------------- | -------------------------------------------------------------------------- |
| player-2          | `#64748B`              | Secondary player/opponent color in charts (cool slate)                     |
| player-2-text     | `#475569`              | Player 2 text on white or soft-slate bg (WCAG AA)                          |
| player-2-soft     | `#F1F5F9`              | Player 2 soft pill/highlight background                                    |
| player-1-text     | `#3B82F6`              | Player 1 text — Signal Blue; the darker `#1D4ED8` retired 2026-09-13       |
| player-1-soft     | `#EFF4FF`              | Player 1 soft pill/highlight background                                    |
| player-1-bar-tint | `#BFD5FB`              | Player 1 non-leader bar fill (on `#F3F3F3` track)                          |
| player-2-bar-tint | `#CBD5E1`              | Player 2 non-leader bar fill (on `#F3F3F3` track)                          |
| alt-success       | `#22C55E`              | Progress bar success (Tailwind green-500)                                  |
| alt-error         | `#EF4444`              | Video/inline error states (Tailwind red-500)                               |
| alt-error-dark    | `#DC2626`              | Darker error emphasis (Tailwind red-600)                                   |
| warning-bg        | `#FFFBEB`              | Warning banner background                                                  |
| warning-border    | `#FDE68A`              | Warning banner border                                                      |
| warning-text      | `#92400E`              | Warning banner text                                                        |
| danger-bg         | `rgba(229,24,55,0.06)` | Error notice strip background (the warning triple's red twin)              |
| danger-border     | `rgba(229,24,55,0.20)` | Error notice strip border                                                  |
| danger-text       | `#C41530`              | Error notice strip text and glyph (`--danger-hover`; clears 4.5:1 at 11px) |

> Violet was retired from player attribution in v2 review decision C, and the
> values above are the slate that replaced it — you own Signal Blue, the
> opponent recedes. The migration landed: `globals.css`, `player-colors.ts` and
> `data-viz.ts` (whose violet ramp is deleted, not repointed) all transcribe
> `colors.css` now, and `scripts/check-design-drift.mjs` check 5 fails if any of
> them drifts from it again.
>
> The two files that still painted violet were both unreachable and have since
> been deleted, so no exclusion is needed: every file the checker reads now
> transcribes `colors.css`.

---

## Spacing

### Standard Gap Scale

| Gap       | Value | Use                       |
| --------- | ----- | ------------------------- |
| `gap-0.5` | 2px   | Tight inline spacing      |
| `gap-1`   | 4px   | Minimal (inline elements) |
| `gap-1.5` | 6px   | Small (icon + label)      |
| `gap-2`   | 8px   | Small-medium              |
| `gap-2.5` | 10px  | Icon + text pairs         |
| `gap-3`   | 12px  | Medium (list items)       |
| `gap-4`   | 16px  | Medium-large              |
| `gap-5`   | 20px  | Match row spacing         |
| `gap-6`   | 24px  | Section spacing           |
| `gap-8`   | 32px  | Major section spacing     |

### Padding Patterns

- Card internal, **content card**: `p-5` (20px) — `--pad-card`
- Card internal, **table card**: `px-6` (24px) sides, `pt-0.5 pb-1.5` — not a
  free choice: rows pull back `-mx-4` (16px) for the hover wash, so 24px is
  exactly what leaves the designed 8px inset. At 20px the wash would sit 4px
  from the edge. Vertical stays tiny because the 52px row owns the rhythm and
  card chrome must not add a second one.
- Page container: `px-14 pt-5` (56px / 20px) — `--pad-page-x`
- Compact horizontal: `px-4`
- Medium horizontal: `px-6`
- List item vertical: `py-2.5` to `py-3`
- Button: `px-3 py-1.5`
- Card header: `h-14 px-5` or `px-6 py-4`
- Every full-viewport dashboard page pads `20px 56px`, the value all six locked Platform Audit frames draw; the sticky header sits _inside_ it at 24px on purpose — full-bleed chrome, inset content. Reading-width pages (settings, help, the wizard) are capped by a max-width instead and do not use it. _(The v2 default `px-8 py-10` is retired: it was referenced by no file, and three pages had drifted to 28/32/40 against it.)_

### Chrome Dimensions (v3)

Sidebar and header sizes, tokenized in `spacing.css`. No layout-grid value
above changed — these are new, additive names for the icon-rail chrome.

| Token             | Value | Use                                                              |
| ----------------- | ----- | ---------------------------------------------------------------- |
| `--rail-width`    | 64px  | Collapsed sidebar width                                          |
| `--panel-width`   | 232px | Expanded sidebar width                                           |
| `--rail-row`      | 40px  | Sidebar row height, both widths                                  |
| `--rail-icon-col` | 40px  | Fixed icon column, both widths — only the edge travels on toggle |
| `--header-h`      | 44px  | Sticky header height                                             |

---

## Border Radius

**Write the token, never the Tailwind name.** `globals.css` rebases Tailwind's
radius scale on `--radius: 0.625rem`, so here `rounded-sm/md/lg/xl` are
6/8/10/14px. `check-design-drift.mjs` check 11 fails on them, and on any
literal from 4px up, in the dashboard and `ui/`. 1–3px stays literal: skeleton
bars and chart marks are smaller than any step.

| Token             | Value                                     | Use                                                                        |
| ----------------- | ----------------------------------------- | -------------------------------------------------------------------------- |
| radius-card       | `rounded-[14px]`                          | Cards (primary)                                                            |
| radius-modal      | `rounded-[var(--radius-card)]` (14px)     | Modals, large cards                                                        |
| radius-dropdown   | `rounded-[var(--radius-dropdown)]` (12px) | Every menu, the calendar, popovers, smaller modals                         |
| radius-element    | `rounded-[var(--radius-element)]` (8px)   | Nav items, menu rows, sidebar items, rows                                  |
| radius-button     | `rounded-[6px]`                           | All action buttons and CTAs (primary, secondary, outline, danger)          |
| radius-input      | `rounded-[6px]`                           | Form inputs, selects, textareas (matches button radius)                    |
| radius-badge      | `rounded-[6px]`                           | Change badges, small tags                                                  |
| radius-cell       | `rounded-[4px]`                           | Heatmap cells, tiny elements                                               |
| radius-score-card | `rounded-[var(--radius-dropdown)]` (12px) | Score cards, upload modal panels, video section                            |
| radius-pill       | `rounded-full`                            | Filter pills, tab pill containers, avatars, dots, indicators (NOT buttons) |

---

## Shadows

| Token                | Value                                        | Use                                                                         |
| -------------------- | -------------------------------------------- | --------------------------------------------------------------------------- |
| shadow-card          | `shadow-[0px_2px_8px_0px_rgba(0,0,0,0.06)]`  | Default card                                                                |
| shadow-card-emphasis | `shadow-[var(--shadow-card-emphasis)]`       | Lift — hover and selection                                                  |
| shadow-card-raised   | `shadow-[0px_6px_20px_0px_rgba(0,0,0,0.12)]` | Raised cards (activity)                                                     |
| shadow-dropdown      | `shadow-[var(--shadow-dropdown)]`            | Dropdowns, popovers                                                         |
| shadow-floating      | `shadow-[var(--shadow-floating)]`            | Dark floating UI                                                            |
| shadow-keycap        | `shadow-[var(--shadow-keycap)]`              | Kbd chips — a **detail effect**, not elevation                              |
| shadow-cta-glow      | `shadow-[var(--shadow-cta-glow)]`            | The primary button's glow, applied by `advButton()` — detail, not elevation |

Literal values live in `src/styles/design-system/effects.css` (and are listed
in DESIGN.md's effects-token ledger) — reach for the token, not the literal, so
a change to the value reaches every call site. `shadow-card` and
`shadow-card-raised` are the exception: they are `--shadow-card` and
`--shadow-card-elevated` from `globals.css`, which effects.css deliberately does
not redefine.

Tailwind utility shadows are also used in specific contexts:

- `shadow-none` — Explicit shadow removal (buttons, flat elements)
- `shadow-xs` — Upload modal cards, subtle elevation
- `shadow-sm` — UI component defaults (shadcn/ui base)

---

## Animation & Motion

### Easing Curves

| Name               | CSS token         | Value                      | Use                        |
| ------------------ | ----------------- | -------------------------- | -------------------------- |
| EASE_CURVE         | `--ease-primary`  | `[0.25, 0.46, 0.45, 0.94]` | Primary custom easing      |
| EASE (spring-like) | `--ease-out-expo` | `[0.23, 1, 0.32, 1]`       | Header, layout transitions |
| EASE_CHART         | `--ease-chart`    | `[0.2, 0, 0.4, 1]`         | Chart/data transitions     |

Three curves, one set: each row's Framer array and CSS token are the same
curve. Use the token on the CSS side so a component animating in both places
stays in step — `--ease-primary` and `--ease-out-expo` have `var()` call
sites; `--ease-chart` is still hard-coded as a literal wherever it appears.

**Forbidden**: bounce, elastic, glassmorphism effects.

### Duration Scale

Four named tokens in `effects.css` cover the CSS side. Prefer them in new
work; the `duration-200` / `duration-150` utilities in the recipes below are the
same values written the older way, and are not a defect to go fix ad hoc.

**(v3)** 200ms for hovers, the rail width and the drawer slide; the rail
collapse is choreographed (labels out in 80ms, then the edge travels); 300ms
page-enter with an 8px rise; 400ms is the dark tooltip's deliberate reveal.
Press = scale 0.97 on buttons, 0.998 on rows.

| Token               | Value | Use                                                                                                                             |
| ------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------- |
| `--duration-fast`   | 150ms | Micro-feedback, colour swaps                                                                                                    |
| `--duration-hover`  | 200ms | Hover and colour transitions (`advButton()` uses this; its press is a separate hard-coded 80ms — 200ms there reads as a bounce) |
| `--duration-enter`  | 300ms | Page and section enter (+8px rise) — reserved, no `var()` call sites yet                                                        |
| `--duration-reveal` | 400ms | The dark tooltip's reveal and larger reveals — one call site, `globals.css`'s fadeIn                                            |

The wider scale below is the Framer Motion side, where durations are numbers:

| Duration          | Use                                   |
| ----------------- | ------------------------------------- |
| `0.06s` – `0.08s` | Quick micro-feedback                  |
| `0.12s` – `0.15s` | Fast UI responses                     |
| `0.2s` – `0.25s`  | Button animations, hovers             |
| `0.3s` – `0.35s`  | Page transitions, fade-ins            |
| `0.4s`            | Component transitions, stagger groups |
| `0.5s`            | Slower reveals                        |
| `0.6s`            | Larger reveals, chart animations      |
| `0.8s` – `1s`     | Progress rings, loaders               |
| `1.2s`            | Sparkline path draw                   |

### Standard Motions (Framer Motion)

```tsx
// Fade + slide up (cards, sections)
initial={{ opacity: 0, y: 8 }}
animate={{ opacity: 1, y: 0 }}
transition={{ duration: 0.3, ease: EASE_CURVE }}

// Stagger children (KPI cards, lists)
transition={{ delay: index * 0.05 }}

// Scale press feedback
whileTap={{ scale: 0.97 }}

// Tab indicator
layoutId="activeTab"

// Inline row reveal — a row that appears inside a column and pushes what is
// below it (the roster's "Not in the lineup" divider, the applied-filter strip)
initial={{ opacity: 0, height: 0 }}
animate={{ opacity: 1, height: "auto" }}
exit={{ opacity: 0, height: 0, transition: { duration: 0.16, ease: EASE } }}
transition={{ duration: 0.22, ease: EASE }} // EASE = --ease-out-expo
```

**Inline row reveal.** Height and opacity together on `--ease-out-expo`,
**220ms in, 160ms out** — exits undercut arrivals, the eye is already back on
the content. Height, not a transform: the point is the space, so the content
below eases with it instead of jumping. The canonical cut is the roster's
bench divider (`team/roster-table.tsx`, `ROW_SLIDE` / `DIVIDER_OUT`). In CSS,
`grid-template-rows: 0fr → 1fr` over a `min-h-0 overflow-hidden` child stands
in for `height: auto`, and the column's flex gap folds into a negative margin
while shut — `.filter-strip-reveal` in `globals.css`. Under reduced motion it
snaps to place with only a 150ms fade in (opacity is kept, travel is dropped)
and shuts at once.

### Nothing on screen jumps

If a click changes where something already on screen stands, it travels there.
Fading in only the new part is not enough: what it pushed still jumps. Use the
piece that fits, never a new one:

| What moves                                     | Use                                                                         |
| ---------------------------------------------- | --------------------------------------------------------------------------- |
| A row opens or shuts and pushes its neighbours | `.inline-reveal` (`globals.css`), 220ms in, 160ms out                       |
| A block changes size as its content is swapped | `AnimatedHeight`, 220ms                                                     |
| The same rows stand in a new order or place    | Read where they stood, then `translateY` to rest (`list-change.tsx`), 280ms |
| One thing becomes another in the same place    | Fade only (`note-word-in`), 200ms                                           |

- Keep a row that can open in the page, shut and `inert`. One drawn only when
  open has no way out, so it leaves with a jump.
- Never move what a key press is typing into, and never on page load, on
  scroll or as data arrives: a skeleton of the right size does that job.
- Hold it with `glides()` (`tests/fixtures/glides.ts`), which reads the
  thing's place on every frame of the move.

### Reduced Motion

Always respect `prefers-reduced-motion` — skip transforms, keep opacity transitions.

---

## Layout Patterns

### Title Slot (v3)

The page title is the **first element in the scroll body** — `.text-display`
(30/300 on a 36px line; the rulebook quotes −0.4px tracking, the class ships
−0.6px) with a 32px top margin and **never an eyebrow above it**. The summary
line and the actions sit on its baseline; counts live in the summary line
("6 players · 2 invites pending"), never on pills. A header carries at most
one primary, its companion `ghost`. Home is the exception: it opens on "Your
season" at 24px so the first display type is a KPI number (Personal Home
Recipes). Shipped on `settings/layout.tsx`, `team/(home)/page.tsx`,
`team/roster/(list)/page.tsx`, `help/page.tsx` and the opponents pages.

```
// Title — first in the scroll body, 32px above it
text-display   // = font-light text-[30px] leading-9 tracking-[-0.6px] text-[var(--ink-900)]
// Summary line, on the title's baseline
text-[13px] text-[var(--ink-600)]
```

The pre-v3 page heading — a 10px eyebrow (a date, a count) 12px above the
title — is retired. Where a page still draws one, it is drift.

### Page Container

```
px-14 pt-5 pb-8        /* 56px sides · 20px top — see Padding Patterns */
```

### Two-Column (Main + Sidebar)

```
grid grid-cols-1 lg:grid-cols-[5fr_2fr] gap-8
```

### Stacked Sections

```
flex flex-col gap-6
```

### Icon + Text

```
flex items-center gap-2.5
// Icon: size-3.5 strokeWidth-1.5 text-[#8A8A8E]
```

---
