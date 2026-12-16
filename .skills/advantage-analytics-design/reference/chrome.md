# Navigation Chrome, Dialog, Dropdown/Menu, and the Glyph Registry

> Part of the Advantage Analytics design system. Read
> `.skills/advantage-analytics-design/SKILL.md` first — it carries the Banned
> list, the precedence rule and the routing table into this directory.

## Navigation Patterns

### Icon Rail Sidebar (v3)

Two committed widths only — `--rail-width` (64px) ⇄ `--panel-width` (232px) —
moved by a toggle row (`⌘\`), **never a hover peek**: charts must not resize
under a reading cursor. `--rail-icon-col` (40px) holds a fixed column at
_both_ widths, so only the edge travels; labels fade in behind it (out 80ms,
then the edge moves after an 80ms delay, in 120ms) so text never clips
mid-word. Persisted per device; auto-collapses below 1280px without
overwriting the saved preference. Rows are `--rail-row` (40px).

```
h-[var(--rail-row)] rounded-[var(--radius-element)] text-[13px] whitespace-nowrap
// Resting / hover:
text-[#8A8A8E] hover:text-[#3C3C43] hover:bg-[#F5F5F5]
transition-colors duration-200
// Active — surface-subtle wash + ink-900 glyph/label, NO stripe, NO blue.
// Blue is reserved for actions; being where you already are is not one.
bg-[var(--surface-subtle)] text-[var(--ink-900)]
```

`rail-item.tsx` is the live implementation of this rule — it predates this
doc entry, so treat any other "active = blue" pattern elsewhere in the repo
as drift to fix, not a second valid style. The workspace-switcher menu's
_current_ row is bare — no wash, no hover — marked only by a blue check
(per the v3 `SidebarNav` bundle, which retired the earlier blue-soft wash
there; the check is the one chroma the sidebar spends). Tabs are unaffected — they keep the 2px
blue underline (`layoutId="activeTab"`): a tab is a choice, a nav row is a
location.

**Workspace row** heads the rail and doubles as the switcher: 26px mark
(initials on a 6px-radius square — blue fill for personal, ink-900 for team),
sub-label flips to "Switch workspace" on hover. Team workspaces swap the nav
list entirely (Team Home · Roster · Compare — no team "Matches" until that
page scopes itself). The collapsed rail shows the workspace mark, not the
logo. Entities are squares, people are circles: workspace, program and engine
marks sit on 6px-radius squares; the `Avatar` is the one circle.

### Dark Tooltip (v3)

The load-bearing primitive for icon-only chrome — every icon-only control
must answer hover with one, plus a matching `aria-label`.

```
bg-[var(--ink-900)] text-white rounded-xl shadow-[var(--shadow-dropdown)]
// No caret. 400ms reveal (the system's one deliberate-reveal duration —
// instant re-show within the same cluster once open), 6px offset.
label: 12px/500 white
detail (optional 2nd line): 11px, white at 64% opacity
shortcut (optional, mono): the keybinding, e.g. "⌘K"
```

Replaces v2's white floating box — v2's `label`+`content` API becomes
`label`+`detail`. At 64px the icons ARE the interface, not a puzzle; the
tooltip is how a collapsed rail keeps every label without keeping the space.

**Icon-first, three rules:** every icon-only control has an `aria-label` and
a dark `Tooltip`; glyphs sit in fixed square hit targets (28 / 32 / 40px) so
nothing shifts when labels come and go; the label is never gone — collapsed,
it moves into the tooltip. `SidebarNav`, `ActivityTray`, `DataTable`'s row
actions and `EngineChip` ship the treatment built in: import the primitive,
never redraw the dark box, never double-wrap those. `side`: top (default) ·
bottom (header chrome) · right (rail rows). It names; it doesn't explain
paragraphs — stat definitions may use `label` + `detail`, and nothing
essential lives only in a tooltip.

**The dark `Tooltip` is the product's only tooltip.** It names a **control**
whose label is not on screen — icon-only chrome, and nothing else. Never
wrap a text link in one: it would sit inches from real ones on icon buttons
and turn the pattern into decoration.

**A native `title` is not a design element and mostly should not be there.**
The browser draws it in the OS's own style — a pale box on one machine, a
dark rounded one on the next — so it lands on a considered page as a foreign
object, and it does not exist at all on touch. Never use it to say what a
control does; a link's destination is carried by the link (ink → blue). For
clipped text, **remove the clipping instead of explaining it**: a name in a
340px drawer wraps to two lines, and the panel scrolls anyway. Where the
frame genuinely cannot give the height — a 52px table row — let it truncate
bare: CSS truncation hides nothing from a screen reader, the text stays in
the DOM and is read in full, and the record's own drawer is one click away
with the name entire. That leaves `title` for the case with no such route,
where the clipped string is the only copy on screen and nothing can open it
— a raw email on an invite row is the shipped example.

### Touch (iPad)

The dashboard runs on an iPad held in the hand, with no mouse paired. A finger
has no hover, so anything a mouse finds by hovering needs a second way in.
Every rule here sits behind the `touch:` variant (`globals.css`: `(hover: none)
and (pointer: coarse)`), so **a mouse or trackpad never sees a touch rule**. A
paired trackpad reports `hover: hover` and gets the desktop page unchanged.
`/design/ipad` shows each rule beside the iPad's view without it, and
`data-force-touch` turns the rules on in a desktop browser for review.

- **Tap areas are 44px; glyphs keep their size.** A control under 44px takes
  `touch:hit-area`, an invisible `::after` centred on the glyph. Where two
  areas would overlap (the film transport), add touch-only spacing rather than
  growing the glyphs.
- **Press-and-hold names a control.** The dark `Tooltip` opens on a 500ms hold
  on touch and closes on the next press anywhere. A tap only performs the
  action and never opens the label. This lives in `ui/tooltip.tsx`, so every
  `ChromeTooltip` and rail row inherits it. Never add a second, touch-only
  tooltip.
- **Press-and-hold previews; a tap navigates.** A tile whose hover opens a
  detail popover (`KpiTile`) opens it on a hold on touch, like a peek in Photos
  or Mail. The hold never follows the link.
- **Chart readouts answer a tap or a drag.** Tapping a mark or dragging across
  a chart selects the nearest point and shows the same readout. It stays until
  a tap outside. Scrub surfaces take `touch-action: pan-y` so a vertical swipe
  still scrolls the page.
- **Nothing hides behind hover.** A control that fades in on
  `group-hover` takes `touch:opacity-100` and is always visible on touch.
  `tests/touch-hover-reveal.spec.ts` fails a new one that forgets.
- **Below `lg`, peek drawers slide over.** The 340px drawer becomes a fixed
  sheet over the page with a scrim that closes it, instead of disappearing
  (and taking a record's Edit and Delete with it).
- **Heights are `dvh`, never `vh`.** Safari's `100vh` is its height with the
  toolbar hidden. Fixed full-screen surfaces pad with `env(safe-area-inset-*)`,
  since the root viewport is `viewport-fit=cover`.

### Activity Tray (v3)

Header icon (Lucide `activity`, 15px ink-700 in a 28px radius-8 square) + 6px
Signal-Blue dot at top 3px / right 3px — presence, not arithmetic: **no numeric badges anywhere in the chrome**, the
count lives only in the tooltip ("2 in flight") and matching `aria-label`.
Opens a 360px "Activity" panel on the popover primitive's own 14px hairline
surface, named for the trigger that opens it. One job: what is happening and
what is waiting on you. Navigation only — the tray never submits, retries or
rebuilds anything; those actions live on the match page and in the drawers.

The 14px leading column carries state, never air, and borrows the analysis
stepper's own marks (`StepMark size="compact"`) so a mark means the same thing
on the match page, in the drawers and here. Rows:

- **Invitations** — blue dot (waiting on you); Accept as a two-step text
  action, plus Details. One that answers the viewer's own join request reads
  "Your request to join <program> was approved" on the same row.
- **In-flight work** — the stepper's compact spinner (`motion-reduce` stops
  it), 3px progress track, live sheen only while something is actually
  running, no ETA line — the bar is the estimate.
- **Stopped analyses** — the stepper's compact fail mark. The whole row is one
  link: match name (12px medium ink-900) over a one-line reason (11px
  ink-500, from `TRAY_REASON`), both truncating, never wrapping; a trailing
  grey action word (ink-600, ink-900 on row hover/focus) + 13px ink-400
  chevron. The word says where the click goes: "Add video" (upload stopped,
  recording rejected → the wizard on this match) or "Open" (retry, rebuild
  stats, wait/ask → the match page); "Start over" only when a failure has no
  class. Always visible, because touch has no hover. No bordered button, no
  blue. A stalled hand-off is a stopped row too ("Couldn't send for
  analysis", or its wait/ask cause). A stats-unavailable match is not a row:
  its timeline is ready, so it is not a failure and never lights the dot.
- **Joins** (staff of a team workspace only) — "<name> joined the team"
  (ink-400 `Users` glyph, role subline, opens the Roster); news, so it trails
  the waiting rows behind a hairline and never lights the dot.

Blue in the tray means waiting on you: the trigger's dot and the invitation
row's dot, nothing else. Settled successes are not rows; the footer
"Everything that finished" opens the matches list. A grey workspace chip in
the header (`WorkspaceScopeChip`, shared with the search palette) names the
scope; a tail row per other workspace says "N uploads running in X" behind a
hairline. Trigger: solid dot = something here is moving or waiting; hollow
ring = only elsewhere; nothing = quiet. No "mark all read" — the mark clears
itself.
Empty state: "Nothing running here."

**Getting set up** — while a setup step is open in the active workspace, a
section sits above the feed: "Getting set up" (12px medium) with "1 of 3"
right, a 3px step bar (done `--blue`, open `--border-medium`), then one row
per step at the tighter `py-2` measure. A done step is a 14px ink-400 `Check`
and a muted label; an open one is a link with a 14px ink-700 `Circle`, the
label, and the stopped row's trailing grey word + chevron naming where it
goes. Setup is a standing state, so it is **never counted**: not in the
trigger's dot, not in the tooltip sentence, and no blue dot on its rows — the
step bar's filled segments are its only blue. All steps done, no section.
Personal: a tour of the sample report (done once either report tour is),
hand and backhand, report notifications. Team (staff only): roster,
a dual while the Schedule is open, a first match. Team Home keeps a one-line
pointer on its title's summary line — the same ticks and one 11px blue link, "Finish
setup: send a first match →". _Not shipped: its component had no importer and was deleted 2026-11-30._ _Shipped:_
`activity/tray-setup.ts`, `lib/data/setup-progress-server.ts`.

### Header (v3)

```
sticky top-0 z-30 h-[var(--header-h)] px-6 bg-white
border-b transition-colors duration-200
// Default: border-transparent
// Scrolled: border-[#EBEBEB]
```

Right cluster (gap 6): breadcrumbs · page-status slot (11px ink-400, leads
the cluster when a page has something to say, e.g. "Draft saved") · search ·
activity · divider (1×14, `--border-medium`) · account.

**Search trigger drops its keycap.** Ghost control, 28px height, radius 8,
symmetric `0 8px` padding, 14px search icon (`--ink-500`) + "Search" 12px
(`--ink-600`). `⌘K` (`⌃K` on Windows) stays bound but shows only in the dark
tooltip — never as a visible keycap in the bar. A bare magnifier doesn't say
what it searches; naming it does.

**Account**: 26px initials avatar (the chrome's one circle — icon buttons
elsewhere are 8px-radius squares) + 12px chevron rotating 180° on open, pill
hover wash, 288px menu on the popover primitive's own 14px hairline surface
(`MENU_ROW_CLASS`, 9px rhythm). The profile menu carries quiet role/plan capsules
(grey — neither is an action) and the workspace list again, under a quiet
sentence-case "Workspace" label (11px `--ink-400`), never an eyebrow.

**The search palette's group labels follow the menu rule** (2026-10-15): "Jump
to", "Recent", a workspace's name in a wide search — 11px `--ink-400`, sentence
case, the same as `FloatMenuLabel`, never `.eyebrow`. A dialog, but it floats
over the page like a menu and should read like one; and a workspace name in
tracked capitals is the long proper noun eyebrows treat worst. The footer's
legends ("> commands", "@ players") stay lowercase: they caption a keycap, the
way `esc` does, and are not headings.

**On Home the breadcrumb slot carries the greeting:** "Good morning, Jordan"
12/500 + `text-micro` "Personal · Monday, Aug 24" — so the body can open on a
number (Layout Patterns → Title Slot). _Shipped:_ `dashboard/header-greeting.tsx`,
on `/dashboard` in a personal workspace only; the body's greeting h1 is gone.

**One search per screen:** the header owns `⌘K`; a list page never adds a
second search box. Keyboard map: `⌘K` search (the header's one binding) ·
`⌘\` rail collapse (the sidebar's) · `⌘U` upload · `⌘S` save settings. Keep
the `isMac` detection — it feeds the tooltip string, not a keycap.

**Workspace title** (v3) — the header's leading slot on
workspace-level pages: school 12px/500 ink-900 + sport `text-micro`,
baseline-aligned, 8px gap, no dash/dot/divider ("Meridian State · Men's
tennis" is wrong — no separator at all). Used when the leading slot IS the
workspace itself (Team Home, empty states); flow pages keep breadcrumbs
instead — never both on the same page.

### Breadcrumb

```
text-[11px] font-normal
// Inactive: text-[#888888] hover:text-[#525252]
// Active: text-[#0D0D0D]
// Separator: ChevronRight text-[#CCCCCC]
```

The breadcrumb is the return path from a record page: back from a report
restores the list it came from, with its drawer still open **(v3)**.

---

## Dialog (v3)

```
w-[440px]           // forms — w-[520px] for compare dialogs
rounded-[14px] shadow-[var(--shadow-dropdown)]
bg-[rgba(13,13,13,0.4)]   // scrim
top-anchored ~96px
padding: 24px 24px 20px, 18px gaps between fields
title: 16px/500 + one-line 12px ink-600 contract sentence below it
close: 28px (h-7 w-7 modal-chrome pattern, see **Chrome Icon Button**, `reference/components.md`)
```

Footer grammar: quiet blue text action left (`footerLeft`, optional) ·
Cancel + **one** primary right — never two primaries. Fields inside use the
underline vocabulary; the active field's rule thickens to 2px blue (see
Focus → "The underline opt-out").

**Every confirmation is `ConfirmDialog`** (`ui/confirm-dialog.tsx`, 2026-09-13,
in-repo — design owner's pick, direction B of the sign-out mock). This geometry
at 440px on Radix `AlertDialog`: a question for a title ("Delete this match?"),
the contract sentence under it, an optional body (`ConfirmProse` for what it
costs, `ConfirmNote` for one icon-led line, or a row showing the subject), the
shared `DialogProblem` line for a failure, and the footer grammar above. The
action is a verb that names its object ("Delete match", never "OK"). While it
is pending, the spinner rides inside the action and Cancel, the X and Esc are
all held.

- **What a confirm costs is prose, never bullets** (2026-09-22, in-repo —
  design owner's pick, direction C of the dialog-list mock). `ConfirmProse`:
  at most two paragraphs at 12px/1.6 `--ink-700` (body-sm — the contract
  sentence's size, so the body never outranks it), no fill behind them, with
  two or three load-bearing nouns in `Em` (`--ink-900`, 500) and any line that
  carries no consequence — where you land afterwards, how to come back — in
  `ConfirmAside` at `--ink-500`. A bulleted list promises items the reader
  will compare or count, and nobody compares consequences; they read for the
  gist and press the button. Three short nouns are a sentence and need no body
  at all (Delete match now has none). The cost is that each dialog's copy has
  to be written rather than assembled from an array, which is the point.
  _Supersedes (v3): "an optional body (`ConfirmList` for what it costs,
  `ConfirmNote` for one icon-led line, or a row showing the subject)" — where
  `ConfirmList` was a `--surface-subtle` tub of 11px middot bullets, hand-
  copied into Leave team, Make owner and Remove player beside its two real
  callers._
- **Past two paragraphs, group instead of writing longer.** Facts that are
  genuinely unrelated — five of them, half losses and half reassurances —
  want two labelled runs ("You give up" / "Stays put"), not a third paragraph.
  Nothing ships in that shape yet; Remove player and Make owner are where it
  would land first.

- **Red only when something is lost.** `tone="danger"` (`danger-solid`) for a
  match, an event, entered scores, unsaved edits. Anything else — signing out,
  signing out everywhere — is the blue primary.
- **Multi-step confirms stay on `RosterDialog`** at the same 440px (Leave team,
  Make owner), because their done step re-renders the same dialog; swapping
  components between steps would close and reopen it.
- **No `window.confirm`, no hand-styled `AlertDialogContent`.** Settings'
  leave-without-saving prompt was the browser's own box; the tab-close
  `beforeunload` is the one native prompt left, because it cannot wait on React.
- **Sign-out names the account.** One dialog for both scopes: an account row
  (avatar, name, email, "This device") and "Sign out everywhere" as the quiet
  footer link, which swaps the same dialog to "Sign out of every device?". The
  word is "Sign out" everywhere.

> Retired (2026-09-13): the 320px "Log out" card with a red icon disc, red
> 10px uppercase tracked buttons and no close; the 448px delete dialogs at
> 16px and 14px radii with 36px buttons; the stock `AlertDialog` (8px radius,
> 18px semibold title, blue action for removing set scores); and a
> one-click, unconfirmed "Sign out everywhere".

---

## Dropdown / Menu

**Primitives, not a class recipe** (2026-09-07, in-repo): every dropdown is
built from `ui/float-menu.tsx` — `FloatMenu` (the surface, anchored to the
trigger it wraps, `--radius-dropdown`, 5px inset, `--shadow-dropdown`),
`FloatMenuItem` (an 8px-radius row: 12px label, optional 11px `--ink-600`
second line saying what the choice means, `--surface-subtle` on unselected
pointer hover and on keyboard focus, no persistent or pointer-hover fill for
the chosen row, and `ChosenCheck` at the row's right edge — the one colour
that means "chosen"; a leading 12px glyph belongs to action menus, which have
no chosen row), `FloatMenuNote` (the closing sentence under a hairline for the
thing the menu will not do) and `FloatMenuDivider`. **Every select is
`MenuSelect`** (`ui/menu-select.tsx`), composed from those with two triggers:
`underline` for a form field (full width, the caption's hairline, no radius)
and `pill` for the control beside a `SettingsCardRow` label (30px, bordered);
both turn their edge blue while open, and the menu matches the trigger's
width under a field. `value` accepts `undefined` for a genuinely unanswered
required field (paired with `placeholder`) — the trigger then shows the
placeholder in `--ink-400` and no row draws as chosen, rather than guessing an
option or printing the raw value (2026-09-12, in-repo — the upload wizard's
hand/backhand fields).

**No native `<select>` in product UI.** It cannot carry a second line per
option, its popup is the browser's not ours, and drawn as an underline on a
6px-radius box its rule curled at both ends — the bug that retired
`SettingsInlineSelect`. Give an option its second line when the label alone
would not tell a coach what they are choosing ("Staff", "Owner and coaches"),
and leave it off when it would ("Clay").

**Destructive rows rest grey, turn red on intent** (2026-09-13, in-repo — the
Roster row's Options menu and the Schedule drawer's event menu). A delete /
remove row sits last, below a hairline, and at rest reads exactly like its
siblings: label in the menu's own ink, 13px leading glyph (`Trash2`) in
`--ink-400`. On pointer hover **and** keyboard focus the label and the glyph
turn `--danger` together, over the usual `--surface-subtle` wash; the 11px
`--ink-500` consequence line stays grey. No standing red label, no red icon at
rest — red marks the moment of intent, not the row's existence. Menu-row glyphs
are never `--blue` either (that colour is reserved for "chosen"). The confirm
step — `ConfirmDialog` with `tone="danger"` — is where red stands.

The header's account menu predates the primitives and still carries its own
classes; migrate it to `FloatMenu` rather than copying them.

**EntitySelect (v3)** — the "For" field, picking a person or someone new.
Float menu radius 12, 6px padding; rows 38px (radius 8; surface-subtle is an
unselected row's pointer hover and any row's keyboard focus, never a standing
fill on the selection, which is marked by a 13px `--blue` check alone — Signal
Blue is the one colour that means "chosen", in menus and cards alike; the
earlier ink-900 menu check is superseded). The check keeps its own 13px slot at
the row's right edge, after any state pill, so an empty slot still aligns —
drawn by `ChosenCheck`, the same as every other menu (see **Selected-row
check**, `reference/primitives.md`).
Person row = 22px avatar +
12/500 name + 11px ink-500 middot-joined meta. "Someone new" is always first,
above a hairline, dashed-ring avatar. Section labels are quiet sentence case
(11px ink-400) — no uppercase eyebrows inside menus, no nested menus.

**A choice that stays on screen takes the check-dot, not `ChosenCheck`**
(2026-09-28, in-repo — the match report's Share popover). A menu row picks a
value and the menu closes, so its mark is the right-edge `ChosenCheck`. A
popover whose choice stays open beside what that choice does — the Share
panel's "Only you / Anyone with the link" ladder, with the link, Copy and the
send buttons under it — is a small dialog, and single choice in a dialog is the
v3 check-dot `Radio`: 14px, hairline ring at rest, solid Signal Blue with a
white 9px check when chosen, on the **left** of the row. Everything else is
the menu's own vocabulary: the `FloatMenu` surface (320px, 4px inset), 8px
rows with the `--surface-subtle` hover wash and no standing fill on the chosen
one, inset hairlines between groups, and one closing 11px ink-500 sentence.
**Where choosing a rung does something** (the Share ladder mints a public
link), the rungs are `role="radio"` buttons, not native radios: a native group
selects on arrow, so a keystroke meant to reach Copy would publish the match.
Arrows move focus only (roving tabindex, the chosen rung holds the tab stop);
click, Enter or Space chooses. A viewer who may not change it gets
`aria-disabled` rows — never `disabled` — plus a note naming who can. A trailing face stack (22px avatars overlapped 6px on a
2px card ring, then `+N` in 11px ink-500) may sit on a rung that names a
group of people. _Shipped:_ `matches/match-detail/share-match-button.tsx`
(`AccessOption`, `TeamFaces`).

---

### Glyph Registry (v3)

From `nav.ts` + chrome. StrokeWidth 1.5 everywhere except the row-menu
trigger's `MoreHorizontal` (1.75, the one exception).

| Glyph                                                                                                                                                                 | Use                                                                                                                                                                                             | Size                                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `Home`, `Video`, `Calendar`, `BarChart3`, `MessageSquare`, `Users`, `Swords`, `Settings`, `HelpCircle`                                                                | Nav — Home / Matches (both workspaces) / Schedule / Statistics / Ask / Roster / Compare / Settings / Help                                                                                       | 16px (`size-4`)                         |
| `PanelLeftClose`/`PanelLeftOpen`, `ChevronsUpDown`, `Activity`, `Search`, `ChevronDown`/`ChevronRight`/`ChevronLeft`, `ArrowUpRight`, `Check`, `Plus`, `X`, `Loader2` | Chrome — rail toggle, workspace switcher, tray, search, menus, drawer stepping and close; `ArrowUpRight` = "open as page" in a drawer header                                                    | 15px header, 14px inline, 12px chevrons |
| `Check`                                                                                                                                                               | Also `TermMark` — the row mark in the guardian acknowledgments (the join sharing terms are prose now). Blue where something is gained, ink where nothing moves, never blue above a checkbox     | 14px, stroke 1.5                        |
| `MoreHorizontal`, `Pencil`, `Trash2`, `Upload`                                                                                                                        | Row and drawer actions                                                                                                                                                                          | 14px / 1.75 stroke on `MoreHorizontal`  |
| `SlidersHorizontal`, `Timer`, `CircleHelp`, `LogOut`                                                                                                                  | Profile menu — Preferences / Usage / Help / Sign out                                                                                                                                            | 13px                                    |
| `CircleCheck`, `CircleX`                                                                                                                                              | `ResultMark` — match outcome ONLY, never repurposed for analysis lifecycle (that's `StatusChip`'s dot + text)                                                                                   | 14px                                    |
| `Calendar`, `MapPin`, `Swords`, `Film`, `Target`                                                                                                                      | Fixture/event metadata (`Target` = practice; the crosshair icon it replaced is retired)                                                                                                         | 13px, `--ink-400`                       |
| `StickyNote`                                                                                                                                                          | This point has notes — a point row in the Video tab's list and the film room's drawer. Never `MessageSquare`, which is Ask's                                                                    | 12px, `--on-dark-muted` in the room     |
| `ListVideo`                                                                                                                                                           | A playlist — the Video tab's playlist strip, the empty playlist, the Share popover's playlist row, and the playlist note's mark where its writer is not known (the card's note strip and cover) | 13px in a notice strip                  |

`Video` covers Matches in **both** workspaces; `Calendar` belongs only to the
fixtures list (Schedule/Events) — the two must not swap.
