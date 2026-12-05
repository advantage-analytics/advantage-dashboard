# Advantage Design System v2

> **v3 exists and is the current authority on component behaviour.** Claude
> Design project `abcb65f6-4e66-44bc-b9de-b3b47f4313c1` — _Advantage Design
> System v3_. It ships 36 primitives against v2's 21 — the 15 additions are
> `DataTable`, `Score`, `Delta`, `ResultMark`, `InsightCard` (+ `EngineChip`),
> `Notice`, `Avatar` (+ `StatePill`), `Radio`, `EntitySelect`, `ActivityTray`,
> `SlotLine`, `ScoreGrid`, `FieldRow`, `StepBar`, `InlineFacts` — plus
> `guidelines/*.card.html`, an importable app-shell template and its own
> `SKILL.md`. In the project, `readme.md` is the current-state rulebook and
> `CHANGELOG.md` the decision trail (Rounds 10–20 and a platform audit as of
> 2026-09-04). This document still describes the v2 import, which is what the
> repo's tokens came from; where v3 and v2 disagree about a component, **v3
> wins** — and v3 changes no token value, so the ledger below stands. The full
> rule set (icon-rail chrome, dark tooltip, the table laws and peek drawer, the
> wizard primitives) is transcribed into
> [`.skills/advantage-analytics-design/SKILL.md`](.skills/advantage-analytics-design/SKILL.md)'s
> practical sections rather than duplicated here — this file stays the token
> ledger. Four v2 statements below are superseded and marked in place: nav
> active state, hairlines between rows, the Statistics → Trends rename, and
> where the Home greeting lives.
>
> Corrections already taken from v3:
>
> - **Secondary buttons hover to a surface wash, never to blue.** `outline` and
>   `ghost` were turning their border and label blue, which reads as a second
>   primary. v3's `.adv-btn-outline:hover` is `background: var(--surface-subtle)`
>   and nothing else. Fixed in `src/lib/ui/adv-button.ts`,
>   `settings-button.tsx` and `retry-submission.tsx`.
> - **`danger` and `danger-solid` are real variants**, now transcribed into
>   `advButton()`. `danger-solid` is for confirmed destruction only — an action
>   whose cost the person has already read.
>
> v3's own non-negotiables worth repeating here: Signal Blue is the single
> accent and should stay under ~10% of any screen; nav active state is a neutral
> wash, not blue; people-state chips are grey, never blue; a dialog carries one
> primary, never two.
>
> **Provenance.** Imported from the Claude Design project _Advantage Design
> System v2_ (`932d1406-360f-4a6e-8617-5a3c600ecb67`), which was rebuilt from
> this codebase on the `splitstep-integration` branch. It replaces the previous
> v1 `DESIGN.md`/`DESIGN.json` — v2 deliberately did not source those, treating
> them as outdated. `DESIGN.json` has since been deleted from the repo, and
> `PRODUCT.md`'s non-duplicated sections were folded into the end of this file.
>
> Tokens live at [`src/styles/design-system/`](src/styles/design-system/) and are
> imported by `globals.css`. Two of the four files are adapted rather than
> verbatim; each documents what was left out and why. The practical build
> reference is still
> [`.skills/advantage-analytics-design/SKILL.md`](.skills/advantage-analytics-design/SKILL.md).
>
> **The component library is not imported.** v2 ships 21 React primitives that
> overlap the existing shadcn set in `src/components/ui/`. Porting them is the UI
> revamp itself, one component at a time — see
> [`docs/ui-revamp-guardrails.md`](docs/ui-revamp-guardrails.md) first.
>
> **Deferred on purpose — available, not rolled out:**
>
> - **Dark mode.** The `.dark` ramp below is defined and `@custom-variant dark`
>   is wired, but no component reads these tokens yet, so nothing renders dark.
>   It arrives surface by surface as pages are reworked, not as a switch.
> - **The v2 shadow values.** `--shadow-card-elevated` and `--shadow-tooltip`
>   still hold this app's original values, deliberately — v2's differ and a bulk
>   swap would restyle every elevated card and tooltip at once. Use
>   `--shadow-card-emphasis` / `--shadow-dropdown` explicitly on a page you are
>   already reworking.

Design system for **Advantage Analytics** — performance intelligence for competitive tennis. Players (college athletes, serious club players, coaches, parents of juniors) upload match video or SwingVision exports and get trustworthy statistical breakdowns, court visualizations and AI match commentary. The brand voice: **Modern. Athletic. Innovative.** A pro-level training room, not a consumer app.

v2 is rebuilt from the live product code on the `splitstep-integration` branch — the "Advantage Intelligence" era, where the source of truth becomes the player's own match video processed asynchronously by a vision pipeline (vendor never named in UI copy).

## v2 vs v1 — what changed

1. **Dark mode exists.** v1 was "light mode only." v2 ships a full `.dark` scope: inverted ink scale (incl. ink-600), lifted blues (#60A5FA) and danger (#FF6478), player attribution lifted with alpha tints, role-based viz re-ramped (density dark→bright, court #16283F), heavier shadows — all WCAG-AA-verified on #0E0E10. Light remains the default and the product's primary face.
2. **A numbered ink scale.** v1's ad-hoc named grays (ink-secondary/tertiary/muted/label) became a formal ramp — `--ink-900 … --ink-100` — that inverts cleanly in dark mode. Review decisions: `ink-600` #71717A added as the muted-but-readable step (any gray that must be read is ≥600 — 4.5:1+; 500/400 are decorative); `ink-border` merged into `ink-200` (near-twins); legacy names (`ink-dialog`, `ink-tertiary`, `ink-faint`) survive as aliases of 900/600/300.
3. **A second typeface.** v1: "Inter only." v2 adds **Roboto Mono** (400–700) for timestamps, quota readouts and job IDs. Clash Display exists in the code as an unused vestige — intentionally not shipped.
4. **The async lifecycle is component vocabulary.** Advantage Intelligence introduces states v1 never needed: uploading → uploaded → queued → processing → analyzing → ready | failed, plus the real "video processed, analysis pending" state and confidence surfacing (high = silent, medium = one quiet line, low = banner + Review score). `StatusChip` and the Matches-list progress rows encode this. Rule inherited from the spec: **never promise an ETA** — show state or nothing.
5. **One sanctioned gradient.** v1 banned gradient surfaces outright. v2 keeps the ban with a single exception the product shipped: the auth brand panel's blue mesh (`.brand-mesh-gradient`). It appears nowhere else. _(v3 adds one chart-only exception: the sparkline's area fill, the stroke colour fading 18%→0 under the line — never on chrome.)_
6. **Tint ramps replace one-off hexes.** A deliberately small blue set — wash 8% + selection 12% (4% retired as an alias) + 30/40% rings — success 4/20%, danger 15%. Blue tints are for interactive states only (nav active, selection); informational capsules are neutral — surface-subtle + ink text (the `--blue-ink-*` aliases and globals.css's tonal blue ink were removed 2026-09-03; nothing used them).
7. **Keycap kbd + raised surface.** `--surface-raised` + `--shadow-keycap` give shortcut chips a physical keycap treatment (v1's kbd was a flat gray chip).
8. **Elevation as four roles.** rest → lift → float → top (review S2): card / card-emphasis / dropdown / floating. `card-elevated` and `tooltip` retired into lift/float (legacy names alias); keycap + cta-glow reclassified as component details, not elevation.
9. **Player attribution formalized.** You own Signal Blue; the opponent recedes to cool slate #64748B (violet retired from attribution in review — it survives only in multi-series viz ramps). Each side has bar-tint + AA text values; legends are the 2×12 tick + ink name (the system's one mark vocabulary), comparison bars are 4px (review L3+B2).
10. **IA direction (from the UX brief, recommended not shipped):** Statistics → **Trends**, new **Ask** surface, jobs tray, workspace switcher for teams. Components here (SidebarNav, StatusChip) are built to serve that roadmap; the UI kit replicates what exists today. _(v3 records the outcome: the Trends rename did not ship — Statistics is Statistics, wired under its old name; Ask shipped as a first-class nav destination; the activity tray and the workspace switcher shipped as chrome.)_

## Content fundamentals

- **Terse, specific, zero cheerleading.** No hand-holding, no gamification, no exclamation marks. "Design for the player who knows what a second-serve percentage means."
- **Claim → evidence → so-what.** Every AI insight is a falsifiable claim backed by real computed numbers (`InsightStatChip`), never LLM-invented figures: _"You won 78% of first-serve points but landed only 54% of first serves — the serve, not the rally, decided the 2nd set."_
- **Sentence case** for UI copy and titles ("Upload a match", "Forgot Password?"); **uppercase eyebrows** for section labels. Buttons are verb-first: "Sign In", "Save changes", "View report".
- **Second person**, present tense: "Your first-serve percentage dropped six points."
- **No emoji, ever.** Unicode arrows (↑ ↓ →) only as trend glyphs.
- **Honest uncertainty.** Low-confidence stats are labeled estimates with a path to correct ("Review score"); failures get plain language + a support path, never raw vendor errors. Waiting states say "in line — we'll notify you", never fake progress.
- **Empty is a state, not a gap to fill.** A region with no data shows what it will be — its labels, its axis, a mark where the value goes — plus one way to make it appear. It never shows a loading skeleton (a skeleton promises something arriving; a permanent one is a status message that isn't true) and never shows fabricated numbers, names or scores: those are claims about this account, and the day the real figure lands at a different value the page has already told a different story. A single clearly quoted **example**, labelled in its own card header, is the one form that can be defended — but it was built for Home's Focus card and rejected there, because it left that card the only one in its column carrying finished prose while its neighbours all showed structure. Treat it as available and expensive, not as the default. Write `—` for an unmeasured value; `0%` is a statement about the athlete. Full rules: SKILL.md → Empty State.
- **Naming:** the analysis engine is **"Advantage Intelligence"** in every user-visible string. The vendor (SplitStep) is internal-only. Greeting: "Good afternoon, {first name}" _(v3: on Home it lives in the header's breadcrumb slot, and the body opens on "Your season")_. Auth flavor line: "Built by former collegiate players. Designed for competitive advantage."

## Visual foundations

- **Monochrome with one chromatic voice.** Cool neutrals #FAFAFA→#0D0D0D carry every surface and word. Signal Blue #3B82F6 = action/emphasis only, ≤10% of any screen (one CTA, one active nav, one focus ring). Win Green #5DB955 / Loss Red #E51837 = match outcome ONLY — never mood, success toasts excepted (a save "wins the point"). Form errors use iOS-red #FF453A, not Loss Red — a typo never feels like losing; the two reds never share a surface (both confirmed in review). _(2026-10-08: the wizard's error **notice strip** is the danger family — `--danger-bg` / `--danger-border` / `--danger-text` — as its footer's missing-fields pill already was; `--error` stays the inline field-error red, and the two still never share a surface.)_ Avoid bare win-green under 12px (2.5:1 on white) — keep it on tints or beside neutral text.
- **Backgrounds:** flat #FAFAFA page, white cards. No imagery, no textures, no patterns. The one gradient is the auth mesh panel. _(v3 states the rule that was implicit: grey is a page you scan, white is chrome or a task you're inside — `--surface-page` for browsing surfaces, `--surface-card` for the rail, header, a fixed context column, the peek drawer, dialogs, the wizard and the cards themselves. Cards never nest.)_ Surface slots consolidated in review (U2): seven distinct — page/card (+ muted/raised, which diverge in dark), subtle (hover + disabled fills), ink-100 (hairline/borders/skeleton/chart grid), medium (menu borders); field/skeleton/radar-grid are aliases now.
- **Hairlines divide rows** (#F3F3F3) inside cards and tables — not borders or shadows. _(Superseded in v3: hairlines sit under table **headers** only, never between rows and never around a cell to signal importance; rows separate by the rounded hover wash — SKILL.md → Data Table rule 9. 2026-11-29: rule 9 drops the header hairline too, on the tables it names.)_ Card headers are quiet (review H3): eyebrow + optional 11px blue text action, no rule below — whitespace separates header from content. Signature pattern: a standalone 10px/2.5px-tracked uppercase eyebrow opens every section (no rule; whitespace does the separating).
- **Type:** Inter 300 for heroes and big numbers — the display ladder is five twin-free steps (review D2): 16 title · 24 title-lg · 30 display (headline merged in) · 40 score · 56 brand-hero. 400 body at 13px, 500 eyebrows. Scoreboards and stat values are 400 (review W3) — ink contrast (900 vs 500/300) separates lead from trail, never weight; numerals never exceed 400. Roboto Mono (confirmed in review) for machine values only — timestamps, quotas, job IDs — never stats. `tabular-nums` on any number compared to another. Body copy ≤75ch. No weight above 600.
- **Elevation:** flat by default — four roles: rest (shadow-card, 2/8 · 6%) · lift (emphasis — hover/selection) · float (dropdown — menus, tooltips, modals) · top (floating — dark toasts, dragged). Shadow is earned, never decoration. Cards never nest.
- **Radii:** six shapes (review R2) — 4 cell · 6 button/badge · 8 element · 12 floating (dropdowns, tooltips, video) · 14 surface (cards AND modals) · pill (chips, filter pills, avatars — never standard CTAs or icon buttons). Score-card 10 and modal 16 retired into 12/14; legacy names alias.
- **Motion:** three ease-out curves (`--ease-primary` .25,.46,.45,.94 · `--ease-out-expo` .23,1,.32,1 · `--ease-chart` .2,0,.4,1). 200ms hovers, 300ms page-enter (+8px rise), 400–600ms reveals. Press = scale 0.97 (buttons) / 0.998 (rows). No bounce, no elastic. Reduced motion: keep opacity, drop transforms.
- **Spacing (review P2):** two tiers — the 4px grid (4/8/12/16/20/24/32/40) is layout spacing (12 eyebrow→title, 20 card padding, 24 sections, 32/40 page x/y); half-steps 2/6/10 are component-internal only (10 toggle→label; label→input moved to grid 8 in review F2), never between elements on a page. Never invent new spacers — combine.
- **Hover:** background washes (#F5F5F5 controls, #FAFAFA rows) and text darkening — a blue word rests on `--blue` and darkens to `--blue-hover`, the same pair as a filled button; never ink on hover. `--blue-text`, the darker resting blue for words, was retired 2026-09-03 (design owner's call: two blues read as an off tone) and is now an alias of `--blue`. Never underlines, never color inversions. Nav active = blue-soft wash + blue label (confirmed in review) — _superseded in v3: active nav is a neutral `surface-subtle` wash + ink-900 glyph and label, no stripe, no blue; blue is for actions and where you already are is not one. The rule is shipped in `sidebar/rail-item.tsx`._ Tabs/switchers are unchanged — underline style, 2px blue rule, same vocabulary as Input focus (a tab is a choice, not a location).
- **Focus:** `--focus-ring` = `0 0 0 2px var(--blue)` (solid since 2026-11-30; scopes in `focus.css`) on buttons, links, tabs and pills. `<input>`, `<textarea>` and native `<select>` take `--focus-ring-field` = `0 0 0 1px var(--field-ring), 0 0 0 2px var(--field-ring-30)` — a separate token so fields and actionable controls _can_ diverge, not because they currently do: as of **2026-08-26 both resolve to the same blue** (`--field-ring` aliases `--blue-ring-*`). A neutral grey (`--ink-500`) sat here briefly and was reverted at the design owner's explicit call — one consistent focus colour across every control outweighed conserving the accent per field. The reversion owed no new contrast work: `--blue` already clears WCAG 1.4.11's 3:1 floor against both surfaces the old grey was measured on — 3.68:1 on white, 3.38:1 on #F5F5F5 (`--surface-field`) — independent of why it sits here now. Two layers on the field ring regardless of colour, because the 30% band alone composites too faint to read alone; the opaque 1px layer is what you actually see, the band only softens its edge. `design-system/focus.css` applies both rings automatically by tag, so a field needs no focus class of its own; Radix's `SelectTrigger` is a `<button>` and so takes the ring via the button path, not the field one — same colour today, but a different token, so a future split still works. The file is imported outside any `@layer`, so a Tailwind `focus-visible:ring-*` utility never overrides it — it is discarded. Override by token, not by class.
- **Underline inputs opt out of the ring, not into a second vocabulary.** A field whose own rule visibly changes on focus (thickens, recolours, or both) needs no ring on top of it — that change is already the one indicator WCAG 2.4.7 (AA) requires, and a surrounding ring is explicitly _not_ required once something else on the control clearly shows focus. These opt out with `data-focus-ring="none"`, same as the wrapper-ring case below: auth's `form-field.tsx`, the settings underline input (`SettingsUnderlineInput` / `ProfileSelect`), the schedule lineup editor's `NameField`, and the match-edit dialog's underline fields. The opt-out is earned by an actual on-focus change, not by looking like an underline — `schedule/field-row.tsx`'s defaults row draws a hairline that never changes, so it keeps the neutral ring; that ring is the only indicator it has.
- **The wrapper-ring pattern:** where an input sits inside a bordered box and the box is what reads as the field, the ring is drawn on the box — otherwise it lands inset, floating inside the border. The inner control opts out with `data-focus-ring="none"`, a rule inside `focus.css` scoped to `:focus-visible` rather than an inline `style={{ boxShadow: "none" }}`: inline would suppress the focus ring _and_ any shadow the component ever sets for its own reasons, unconditionally, and invisibly to anyone grepping for focus. Which selector draws the ring depends on what else the box holds, and one of the three live cases is a deliberate exception — SKILL.md → Focus specifies all three, and is the copy to follow.
- **Transparency/blur:** none decoratively; blur only as a rare sticky-bar legibility shield.
- **Data-viz:** role-based palette in `src/styles/design-system/colors.css` (review M1) — You = blue steps (`--viz-you*`), Opponent/context = slate steps (`--viz-opp*`), Good/Bad = the outcome pair (`--viz-good/bad` + softs), amber `--viz-key` for key moments ONLY (break points, momentum shifts), heatmap #F2F2F2→#3B82F6, court fill #D6E4F9. Violet and surface hues retired — categories (e.g. by-surface breakdowns) are text labels + your blue, never hue-coded. Charts only, never chrome — v3's one exception is the upload wizard's quota meter, whose `--viz-you-mid` fill is data-viz (the hours are the player's own), not action.
- **Anti-patterns (banned):** glassmorphism, neon, gradient text, warm/earthy tones, bouncy animation, badges/streaks/confetti, colored left-border stripes, nested cards, emoji icons, weights 800+, hero-metric cards outside the KPI strip.

## Effects tokens — the shipped set

Every custom property `src/styles/design-system/effects.css` defines, with its
live value and where the reasoning lives. `focus.css` defines **no** tokens: it
only consumes the two rings and adds the `data-focus-ring="none"` opt-out
attribute. The file headers record what was deliberately _not_ imported from v2.

The five shadows are printed here because nothing else in this file carries
their values:

| Shadow token             | Shipped value                                                                 | Role                                                   |
| ------------------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------ |
| `--shadow-card-emphasis` | `0px 4px 16px 0px rgba(0,0,0,0.10)`                                           | lift — Visual foundations · SKILL.md Shadows           |
| `--shadow-dropdown`      | `0 8px 30px rgba(0,0,0,0.08), 0 1px 3px rgba(0,0,0,0.04)`                     | float — Visual foundations · SKILL.md Shadows          |
| `--shadow-floating`      | `0px 8px 32px rgba(0,0,0,0.25), 0px 0px 0px 1px rgba(255,255,255,0.06) inset` | top — Visual foundations · SKILL.md Shadows            |
| `--shadow-keycap`        | `0 1px 0 rgba(15,23,42,0.04)`                                                 | detail, not elevation — v2 vs v1 §7 · SKILL.md Shadows |
| `--shadow-cta-glow`      | `0 1px 3px rgba(57,134,243,0.25)`                                             | detail, not elevation — v2 vs v1 §8 · SKILL.md Shadows |

The other nine are accounted for without being re-printed, deliberately: the
three `--ease-*` curves under Motion above, the four `--duration-*` steps
(150/200/300/400ms) in SKILL.md's Duration Scale, and `--focus-ring` /
`--focus-ring-field` under Focus above. A value copied to a third place is a
value that goes stale in two — this section is the ledger that nothing in
`effects.css` is undocumented, not a second copy of it.

Two things in `effects.css` are **deliberately undocumented** as build guidance:

- **The `.dark` block.** It re-declares three of the five shadows —
  `--shadow-card-emphasis` to one layer at 0.5, `--shadow-dropdown` to 0.5 and
  0.3, `--shadow-keycap` to 0.45 — and leaves `--shadow-floating` and
  `--shadow-cta-glow` on their light values. None of it renders: dark mode is
  deferred (the blockquote at the top of this file), so these are staged values,
  not shipped ones,
  and nothing in SKILL.md tells you to build against them.
- **`@keyframes adv-status-pulse`.** Not a token, and not general vocabulary —
  it belongs to `src/components/ui/status-chip.tsx`'s live dot. Opacity only, so
  it costs no layout, and the component disables it outright under reduced
  motion rather than the stylesheet softening it.

## Iconography

- **Lucide only**, strokeWidth 1.5. Sizes: 14px inline/nav (`size-3.5`), 15px header chrome, 12/16/20px supporting, 32px empty states. Never emoji, never hand-rolled SVGs.
- **A list of facts is marked with a 14px `Check`, not a bar.** The guardian consent acknowledgments draw one before each row (`TermMark` in SKILL.md's v3 primitives). _(2026-10-11: the join flow's sharing terms, which also did, are prose now — two short paragraphs in the side panel beside the Join button. Short labels are rows; full sentences are prose.)_ They previously used a 2 × 12px rule, which read as a rendering artefact at `--ink-300` rather than as a mark. Blue where the row describes something gained, ink where nothing moves — and ink, never blue, in any list sitting above a checkbox, because `AuthCheckbox` sets Signal Blue with a white check and the accent has to stay on the control that records consent.
- Product marks live in `/public/icons` (tennis-court, tournament, verified ×2). Provider logos: SwingVision, ATP.
- Logos in `/public/logos`. The design project renames them; the art is the same and already here:

  | v2 name                            | In this repo             | Size                                           |
  | ---------------------------------- | ------------------------ | ---------------------------------------------- |
  | `logo-wordmark.svg` (sidebar)      | `logo4.svg`              | 141×24 — exact match                           |
  | `logo-mark.svg` (collapsed swoosh) | `logo3.svg`              | 46×31 (v2 exports at 30×21; SVG, so it scales) |
  | `logo.svg` (auth lockup)           | `logo.svg`               | 320×57                                         |
  | alternates                         | `logo2.svg`, `logo5.svg` |                                                |

  Nothing needs pulling from the design project. White-on-dark via `filter: brightness(0) invert(1)`.

## Component library — in the design project, not the repo

v2 ships 21 React primitives with `.d.ts` + `.prompt.md` per component:

- `actions/` — **Button**, **IconButton**
- `forms/` — **Input**, **Select**, **Checkbox**, **Switch**, **Textarea**
- `display/` — **Card**, **Eyebrow**, **Badge**, **Kbd**, **Skeleton**, **Tooltip**
- `navigation/` — **SidebarNav**, **Tabs**, **Breadcrumb**
- `overlays/` — **Dialog**
- `data/` — **KpiTile** (+ **KpiStrip**), **StatusChip**, **InsightStatChip**, **FormPills**

Plus 18 specimen cards under `guidelines/` and an interactive UI kit
(`ui_kits/dashboard/` — login → home → matches → match report).

v3 keeps all 21 and adds 15 (36 total), each with the same `.jsx` + `.d.ts` +
`.prompt.md` trio: `Radio`, `EntitySelect`, `ScoreGrid`, `InlineFacts`
(`forms/`) · `Notice`, `Avatar` (+ `StatePill`), `FieldRow` (`display/`) ·
`StepBar` (`navigation/`) · `ActivityTray` (`overlays/`) · `DataTable`,
`Score`, `ResultMark`, `Delta`, `InsightCard` (+ `EngineChip`), `SlotLine`
(`data/`) — plus `templates/dashboard/`, an importable app shell composed from
the bundle. Spec'd but not yet primitives there: the peek drawer, status pills,
the segmented set switcher, the quota meter. The repo's transcriptions so far:
`ui/badge.tsx`, `ui/state-pill.tsx`, `ui/status-chip.tsx`, `ui/kbd.tsx`,
`lib/ui/adv-button.ts`, `lib/ui/adv-field.ts`.

These overlap the existing shadcn primitives in `src/components/ui/`, so they
are **not** imported wholesale. Port them one at a time as surfaces are
redesigned, checking `docs/ui-revamp-guardrails.md` for the components the video
pipeline depends on.

**StatusChip** is the one with no v1 equivalent: it encodes the Advantage
Intelligence job lifecycle from `processing_jobs`. Treatment is a quiet inline
dot + text, no container — chosen over chip/pill variants in review. The repo's
current equivalent is the analysis column in `match-card-list.tsx`.

## Product context — folded from the former `PRODUCT.md`

**Users.** Competitive tennis players and their support network — college
players, serious club players, coaches, parents tracking junior athletes. Not
casual players: they are actively working to gain a competitive edge, and they
come to the dashboard for confidence in their data.

**Purpose.** Turn raw match data into actionable performance analytics. Success
looks like a player checking the dashboard before practice and walking onto
court knowing exactly which pattern to drill.

Brand personality, anti-references and the one-accent rule are already this
file's subject (see the header and Visual foundations). The one `PRODUCT.md`
section with no counterpart here follows.

## Accessibility & inclusion

- **Target:** WCAG 2.1 AA.
- **Contrast:** 4.5:1 for normal text, 3:1 for large text — the ink-scale notes
  above encode which grays clear it.
- **Focus indicators:** every interactive element rings automatically via
  `design-system/focus.css` — see the Focus section above; components write no
  focus class of their own.
- **Motion:** respect `prefers-reduced-motion` — skip transforms, keep opacity.
- **Keyboard:** all interactive elements reachable and operable via keyboard.
- **Screen readers:** semantic HTML, ARIA labels on icons and custom controls.
