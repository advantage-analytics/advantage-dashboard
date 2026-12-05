# Settings Pages

> Part of the Advantage Analytics design system. Read
> `.skills/advantage-analytics-design/SKILL.md` first — it carries the Banned
> list, the precedence rule and the routing table into this directory.

## Settings Pages

> **Provenance.** Unlike the **(v3)** rules above, this section is not
> transcribed from the Claude Design project — it was decided in-repo while
> designing Settings › Teams (2026-09-06) and generalizes to every settings
> page and every card that lists people or meters a quota. It has no round
> number, because round numbers belong to that project's changelog. When the
> project next moves, reconcile this section rather than assuming it agrees.

### Quota widgets — a meter or a row of boxes

The form follows the quantity, not the habit:

- **Continuous quota → meter.** Analysis hours are a duration, so they get the
  6px/3px bar. The **track is a light step of the fill's own hue**
  (`#E4EEFD` under Signal Blue), never neutral `--ink-100`: a grey track only
  colours the part already spent, so state has to be re-read at the boundary
  instead of across the whole bar.
- **Countable quota, small N → unit boxes.** Seats are 25 discrete things, so
  they are 25 8px squares on 2px radius (the DS keeps circles for avatars).
  You can see "three left" without reading a number, which a bar at 20% cannot
  say. Filled = taken, **dashed blue outline = reserved but not yet taken**,
  solid `--ink-400` outline = free (see Person row, below). That middle state is the reason the form is worth it: a held invite
  is a real thing the data tracks and a sentence buries.
- **Never both on one card.** Two quota visuals stacked read as one measure
  drawn twice; the second becomes a count in the title slot.

**Lead with what is left, and say when it renews.** `11h 48m left of 20h`
above `8h 12m / 20h` — the second makes the reader subtract to answer the
question they actually have. The figure is 24px/300 with **proportional**
figures (`tabular-nums` loosens a standalone number at display sizes; reserve
it for columns), and it stays `--ink-900` until there is something to say.

**Severity rides the fill, not the figure**: Signal Blue → `--viz-key` amber at
80% → `--danger` at 100%, each with a short label and a triangle glyph beside
it (_Running low_, _Spent — uploads pause until Oct 1_). Never colour alone.
At amber and red the figure takes the same colour, because then it _is_ the
message.

**Detail unfolds in place.** A per-person breakdown is a disclosure inside the
card, not a link to the page that owns the ledger — those pages are scoped to
the **active workspace**, so a link from a record you have not switched into
shows a different program's numbers. Rows carry an 88px share bar, ordered by
magnitude, plus the in-flight total the meter includes but the list otherwise
omits (_Reserved but not yet finished_).

### Person row in a card

One shape for every person a card lists — members, invitees, usage lines:

```
[22px avatar] [name 12/500] [You] ……… [action or date 11px] [state pill 62px]
```

- **The state pill is a right-aligned column**, `width:62px`, centred text.
  Placed straight after the name it lands at a different x on every row, and a
  long email drags it further than a short name — the column is what makes the
  list scan.
- **The flat role pill is `RolePill`** (`ui/role-pill.tsx`, 2026-10-08) —
  `StatePill`'s geometry, the word from `PROGRAM_ROLE_LABEL`. Every surface
  that states a role as a pill draws it through this, the way `You` goes
  through `YouPill`; a `<StatePill>{capitalize(role)}</StatePill>` is drift.
- **Meta is not a biography.** Role is the pill; a position and a joining date
  beneath the name are a second, softer answer to the question the pill already
  answered. Slot the row's one useful variable there instead — a date on an
  invitation, an action on a member, and on a member's row the **email**
  (11px `--ink-500`, beside the name, staff viewers only, hidden below `sm`):
  a role is given to a login, and a display name can be one word (2026-11-29).
- **The role is a menu on the rows the viewer may change**, in the pill's
  column: `MenuSelect`'s `text` trigger (`Coach ▾`, no border, a wash on hover
  and while open), a 288px float menu with one line per option saying what it
  lets you do, the current one carrying the blue check and, for the owner
  only, a closing note — _To hand over the team, use Make owner on a coach or
  staff member._ **The option lines follow the program's saved policies**
  (`roleNote`, `lib/workspace/role-note.ts`): never a fixed sentence, because
  _uploads for any player_ is false the day uploads are the owner's. The
  invite dialogs' Staff and Coach tiles read the same function. The admin
  team list keeps the 28px bordered trigger. Owner is never an option.
  _Supersedes (2026-11-29): "a 28px bordered trigger (`Coach ▾`), a 212px
  float menu with one line per option saying what it lets you do, the current
  one carrying the blue check, and a closing note — Ownership moves by
  transfer, not from this menu."_
  What the viewer may set mirrors
  `set_program_member_role`: an owner sees coach / staff / player on every
  row but their own; a coach sees staff / player on staff and player rows
  only. A row that is not theirs keeps the flat pill — with a lock glyph
  before it when the viewer is staff, and nothing extra for a player, for
  whom no row was ever a control. Picking commits at once.
- **Pending → outlined pill + dashed-ring avatar.** An `Invited` row is a state
  of the same list, not a different kind of row. The outlined pill deliberately
  matches the **dashed** blue seat box representing that same invite, and the
  dash matches the avatar's dashed ring: invited is dashed on every surface.
  `SeatBoxes` draws a free seat as a solid grey (`--ink-400`) outline, so the
  dash, not the colour alone, is what tells an invite from a free seat.
  _Supersedes (2026-09-22): "The outlined pill deliberately matches the
  outlined-**and-blue** seat box representing that same invite — `SeatBoxes`
  also draws a free seat as an outline, in grey, so it's the colour that marks
  the invite, not the outline alone."_
- **`You` is a grey pill, and only `YouPill` draws it** (`ui/you-pill.tsx`;
  design owner's call, 2026-09-13). `StatePill`'s geometry and colour — 18px,
  10/500 `--ink-700` on `--surface-subtle`. It marks identity, not standing, so
  it sits **beside the name** and the role stays in the pill column; a row
  carrying `You` and a role pill is not two state pills. Every surface that
  marks the viewer uses the primitive: this card, the hours breakdown, the
  transfer receipt, the roster table, the upload wizard's roster menu and
  player fields, and the player profile header. A lowercase `you`, `(you)` or
  `<StatePill>You</StatePill>` is drift, and `scripts/check-design-drift.mjs`
  (check 7) counts it. _The retired rule read "The `You` pill is the one
  sanctioned blue-tinted pill besides "New" (design owner's call, 2026-09-06,
  overriding people-state chips are grey). It marks identity, not standing, so
  it sits beside the name and the role stays in the pill column. 18px,
  `--blue-tint-08` on `--blue`. A third blue pill costs both of these their
  meaning — do not add one." Blue on a card with nothing to click spent the
  action colour on a label, and the wizard already drew `You` grey while the
  roster wrote a lowercase `you`, so the product was marking the viewer three
  ways at once._ The premise that quote names has since gone as well: "New" is
  no longer a pill of any colour — an unread match is marked by a 5px `--blue`
  dot after the opponent's name (Data Table rule 4, `reference/tables.md`) — so
  grey `You` is not a carve-out from a blue norm. No pill in the system is
  blue-tinted.

### Selects on a settings page are `MenuSelect`

The product's own menu (see **Dropdown / Menu**, `reference/chrome.md`, for the primitives):
`underline` under a `SettingsField` caption, `pill` beside a
`SettingsCardRow` label. Options with something to explain — a role, an
upload policy — get the second line; plain values (a surface) do not. There
is no native select left in settings, and none is to be added.

**Who can upload team matches** is a four-rung ladder, not a switch: _Owner
only · Owner and coaches · All staff · Everyone on the team_
(`programs.upload_policy`; `players_can_upload` is derived from it and keeps
the roster's own switch working).

**Players can share match video publicly** is the Policies card's one switch
(`AdvSwitch`, `programs.players_can_share_video`, 2026-10-11). It is a plain
yes/no with no ladder to it, so it **saves on change** instead of riding the
page's draft and Save bar, and — unlike the two ladders above it — **any staff
may move it**, by decision. The card is drawn for staff only, so the switch is
never shown to someone who cannot use it; a refused save steps it back and
prints the reason in the row's description, in `--danger`.

### A field the viewer may not change

Never a `disabled` input: it still looks like an input, so it reads as broken
rather than as not-yours. The recipe is the field, quieted, plus a reason:

- value on a faint `--ink-100` rule (not `--border-field`, which says _editable_)
- a 11px lock glyph before it, value at `--ink-600`
- **the reason in `SettingsField`'s existing `hint` slot, naming the person**:
  _"Ask Alina Fischer, the owner, to change it."_ A lock that does not say who
  holds the key sends the reader to support.

The caption stays plain — no `· owner only` tag, which restates the hint. Note
the cost: the hint makes a locked field taller than its editable neighbours, so
a two-column grid loses its shared baseline. Reserve the hint's line height on
every field in the grid where that matters.

**Field-level gating is presentation only.** The RPC behind the form must
re-check per group, the way `program_invites_role_check` fences `owner` out of
invitations. A greyed field stops nobody with a console.

### Card footnotes and their rule

`SettingsCardFootnote`'s `border-top` earns its place only when the content
above it is **not already hairline-delimited**. Above a field grid, or below a
list whose last row already drew a rule, it is a second line two pixels from
the first. Drop it there and let 14px of space do the work; keep it where the
note closes a figure, a meter, or a paragraph.

### One action, one surface

A settings card must not grow its own copy of an action another page owns.
Inviting a **player** belongs to the Roster: its dialog can bind an invitation
to a player already listed — so their matches and video stay put — and a
second, thinner control produces orphan logins beside existing rows. Staff and
coaches are never roster rows and hold no seat, so the Staff card may invite
them (`StaffInviteDialog`, 2026-09-24, design owner's call): the same
`RosterDialog` shell and `RoleChoice` tiles, Staff and — for the owner only —
Coach, with no player option. The card's header carries that one button, and
an invitation row's meta names its role (`Staff · Sent Sep 19`), since its pill
says only `Invited`.

**People are two cards, Staff and Players** (2026-11-29, design owner's call,
replacing one Members card): each way in sits with the people it admits. The
Players header carries the join link as its state (`Anyone can join ▾` /
`Approval needed ▾`, opening the link popover) beside `Copy join link`; off,
one `Turn on join link` button. Seats sit on Players, in fives, led by what is
left. The Players note counts roster players with no login — they hold seats
and have no row — and ends on the inline `Roster ↗` link.
Removing people stays on the Roster; what a
person **is** — their role, and ownership — is decided on their row here,
because that is where the person is.
_Supersedes (2026-09-24): "The Members card carries no invite field: the
roster's dialog can bind an invitation to a player already listed — so their
matches and video stay put — and a second, thinner control produces orphan
logins beside existing rows."_

**A control that leaves the page wears `↗`, not `›`.** The chevron means
_expands_ or _next step_ and is already spoken for by disclosures; on the same
page as one, an outbound chevron is the same glyph with two meanings. Keep the
outline button and the title slot — only the glyph changes.

### Confirmation is a changed state, not a tick

`--success` is fenced to win/loss (`colors.css`), and a confirmation tick is
exactly the mood use that fence excludes — spend green there and it stops
meaning _won a match_ on a match card. A completed action shows **the rows it
changed**, in the vocabulary of the surface behind the dialog:

```
MR  Marcus Reyes          was Coach   [ Owner ]
CG  Cj Gimena  [You]      was Owner   [ Coach ]
```

Closing the dialog then confirms what was just shown, instead of asking the
reader to trust an assertion.

### Dialog steps

**A step that re-asks what the entry point already answered must not exist.**
_Make owner_ on a member row names the person; a picker step after it opened a
second copy of the member list to choose them again. Where an action can start
from the row that is its subject, start it there and let the dialog begin at
the consequence.

---
