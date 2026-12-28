#!/usr/bin/env node
// Makes the design system machine-checkable.
//
// The design system (.skills/advantage-analytics-design/) is thousands of
// lines of prose across SKILL.md and its reference/ files, so drift returns
// silently: a near-twin grey, a font size in a gap the scale never defined,
// a chart hue inlined instead of imported, a retired colour that three files
// still ship.
//
// ── Why a burn-down and not `=== 0` ─────────────────────────────────────────
// The tree is not clean today. A checker demanding zero would be red on day
// one, and a permanently-red gate trains everyone to ignore it — the same
// reasoning eslint.config.mjs records for the React Compiler rules. So each
// check carries a seed, and BOTH directions fail:
//
//   count > seed  →  regression. New drift landed.
//   count < seed  →  stale seed. Work cleared drift; ratchet the number down.
//
// The second half is what keeps a burn-down honest: a seed that is merely an
// upper bound rots upward as people fix things without lowering it.
import { readdir, readFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";

// T12 closed the blind spot documented above (git-blame this comment for the
// original wording): the walk now covers .css too, so a utility class reached
// via `@apply` — `@apply border-border` in globals.css's own base layer was
// the exact case that motivated this — is counted exactly like one written in
// a component. `stripNonUtilities` does not care which file it is blanking;
// an `@apply` line is just text containing a utility class name, and every
// check below already runs on whatever `walk()` hands it.
const SRC = "src";

// ── The authority ───────────────────────────────────────────────────────────
// ONE file, not three. colors.css is where a colour decision is made; the two
// TypeScript modules below are transcriptions of it, for libraries that need
// runtime values (Recharts, inline SVG). Treating a transcription as an
// authority is how retired colour survives: player-colors.ts still exports the
// violet that colors.css retired in review decision C, so a checker trusting
// it would launder that violet as "in palette" — which is exactly the drift
// this file exists to catch. Check 5 audits the transcriptions instead.
const AUTHORITY = "src/styles/design-system/colors.css";
const TRANSCRIPTIONS = [
  "src/lib/design/data-viz.ts",
  "src/lib/design/player-colors.ts",
];

// ── Token DEFINITION files, as opposed to consumers ─────────────────────────
// Now that the walk covers .css, checks 1 (off-palette hex) and 3 (inlined
// viz hue) need to tell a file that DECLARES a colour from one that USES it —
// otherwise widening the walk turns every `--ink-900: #0D0D0D;` in the design
// system's own token layer into a "finding" against itself, which is not
// drift, it is the source of truth. colors.css is already exempt as
// AUTHORITY; the rest of src/styles/design-system/ and globals.css declare
// the same kind of thing (custom properties, semantic type-scale classes) and
// get the same treatment. This does NOT exempt them from check 4 (shadcn) or
// the default-palette check below — a `@apply border-border` or a stray
// `bg-blue-600` in globals.css is real drift regardless of which half of the
// file it lands in, which is the whole point of this task.
const CSS_TOKEN_DEFINITIONS = [
  "src/app/globals.css",
  "src/styles/design-system/effects.css",
  "src/styles/design-system/focus.css",
  "src/styles/design-system/index.css",
  "src/styles/design-system/spacing.css",
  "src/styles/design-system/typography.css",
];

// ── Allowlist: third-party brand colour, which we do not get to choose ──────
const ALLOWED_HEX = {
  // Google's sign-in mark and its mandated button chrome. Google's brand
  // guidelines specify these exact values; restyling them breaks the terms.
  "src/components/auth/login-form.tsx": [
    "#4285F4",
    "#34A853",
    "#FBBC05",
    "#EA4335",
    "#3C4043",
    "#E8E8E8",
  ],
  // Third-party provider brand pills — each is that vendor's own colour.
  "src/lib/providers.ts": ["#2D8B4E", "#002B5C", "#5DADE2"],
  // Visualizations tab redesign (P1a/P1b): the wall tile's court art draws
  // its own two-tone court — green apron, blue court — instead of the legacy
  // pastel `HalfCourtSVG` palette. Named explicitly as the only new literals
  // the task may introduce (visualizations-tab-phase-1 global-constraints.md:
  // "The only literals allowed: court #86AC91 (out), #6092CE (court) …").
  // Not promoted to colors.css: `CourtArt` is the one call site (Task 9's
  // focused view reuses this component rather than duplicating the SVG), not
  // a role wide enough for a token.
  // `#F8C84F` (G2b) is the ace star's own fill — added to the same literal
  // list, not promoted to colors.css: it's an outcome-independent "ace" read
  // (star shape, not a won/lost/miss colour), one call site, same reasoning
  // as the court/apron pair above.
  // `#9FB3A5`/`#9DB4CE` (G3b) are the desaturated apron/court the design
  // switches to while a heat chart shows (P2i) — same one-call-site
  // reasoning, not promoted to colors.css.
  // `#C9CBCE` (Phase 2A, P2b) is the fullscreen VIEWER's own "miss" grey —
  // the handoff calls it out explicitly as the literal there rather than
  // `--ink-300`, because the viewer's stage is not a white card. Declared in
  // this file (`VIEWER_MISS_FILL`) and imported by the viewer's court, so the
  // court palette stays one allowlisted file rather than two.
  "src/components/dashboard/matches/match-detail/shots/court-art.tsx": [
    "#86AC91",
    "#6092CE",
    "#F8C84F",
    "#9FB3A5",
    "#9DB4CE",
    "#C9CBCE",
    // A zone's wash, and a hexagon's green and the two tints between it and
    // --danger: paint on the court, not on a card.
    "#16305C",
    "#E46B81",
    "#92D892",
    "#5DCD54",
  ],
};

// Mail clients do not support CSS custom properties, so shell.ts must carry
// literal hex — and AGENTS.md requires it to stay a hand-copy of the Supabase
// templates it mirrors. Tokenizing it would break that pairing to no benefit.
const HEX_EXEMPT = new Set(["src/lib/services/email/shell.ts"]);

// ── The type scale, from reference/foundations.md §"Type Scale" ────────────
const TYPE_SCALE = new Set([8, 9, 10, 11, 12, 13, 14, 16, 28, 30, 40, 56]);

// ── shadcn's oklch token layer ──────────────────────────────────────────────
// Checks 1–3 are structurally blind to these: they resolve through CSS
// variables in oklch, so no hex ever appears. Without this check, tooltip.tsx
// painting `bg-primary` (black) where SKILL.md specifies `--ink-900` is
// invisible forever.
//
// The set is DERIVED, because globals.css already encodes the distinction:
// shadcn's @theme entries indirect to a bare variable (`--color-card:
// var(--card)`), while every DS entry carries a literal (`--color-border-card:
// #f3f3f3`). A hardcoded list would have flagged `border-card`, which is ours.
const GLOBALS = "src/app/globals.css";
const THEME_ENTRY_RE = /--color-([a-z0-9-]+):\s*([^;]+);/g;
// Only prefixes resolving from Tailwind's `--color-*` namespace. `shadow-` is
// deliberately absent: it resolves from `--shadow-*`, so `shadow-card` is the
// DS's own token (globals.css:63), not shadcn's `--color-card`.
const TW_PREFIXES =
  "bg|text|border|ring|fill|stroke|divide|outline|placeholder|caret|decoration";

const HEX_RE = /#[0-9a-fA-F]{6}\b/g;
const TEXT_PX_RE = /\btext-\[(\d+(?:\.\d+)?)px\]/g;
const COLOR_PROP_RE =
  /\b(?:fill|stroke|stopColor|color|itemStyle|backgroundColor|borderColor)\s*[=:]\s*\{?["']?(#[0-9a-fA-F]{6})\b/g;

// ── Check 6 — Tailwind's default palette, which colors.css does not own ────
// Nothing caught `bg-blue-600` or `text-gray-500` before this: check 1 only
// sees literal hex, and check 4 only sees shadcn's oklch names. A default-
// palette class is neither — it is a real Tailwind utility that resolves to
// Tailwind's OWN colour, not a DS token, so `bg-blue-600` sits a shade off
// SKILL.md's Signal Blue and nothing before this check could tell.  Same
// prefix list as check 4 (the Tailwind namespaces a colour utility can use);
// full palette + the standard 50–950 shade scale so `border-neutral-200` is
// caught same as `bg-blue-600`.
const DEFAULT_PALETTE_COLORS =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const DEFAULT_PALETTE_SHADES = "50|100|200|300|400|500|600|700|800|900|950";
const DEFAULT_PALETTE_RE = new RegExp(
  String.raw`\b(?:${TW_PREFIXES})-(?:${DEFAULT_PALETTE_COLORS})-(?:${DEFAULT_PALETTE_SHADES})\b`,
  "g",
);

// ── Check 7 — "You", drawn by hand instead of by `YouPill` ─────────────────
// Before it was one primitive the product marked the viewer three ways at
// once: a blue tint in Settings, a grey `StatePill` in the upload wizard, and
// a lowercase grey word on the roster. A JSX text node that is only `You`,
// `you` or `(you)` is how a fourth arrives. `.tsx` only, comments stripped.
// Text nodes only: a `{"You"}` expression or a `label="You"` prop passes.
// The skeleton is exempt: it sizes an invisible placeholder with the word and
// must not paint the live pill's colour.
const YOU_MARKER_RE = />\s*\(?[Yy]ou\)?\s*</g;
const YOU_MARKER_EXEMPT = new Set([
  "src/components/ui/you-pill.tsx",
  "src/components/dashboard/loading/settings-pending.tsx",
]);

// ── Check 8 — a middot segment that starts lower case ───────────────────────
// Dashboard copy is sentence case PER SEGMENT (reference/primitives.md, "Copy
// conventions", 2026-09-30): a line joined by middots is several short
// sentences and each starts with a capital — "Set 2 · Game 5 · Lee serving".
// The rule was applied by hand across ~50 files, and every one of those lines
// is still a hand-typed string, so the next one written can drift straight
// back. This matches a lower-case letter directly after " · ", and after the
// `<span>·</span>` form the hint lines use. Dashboard source only, comments
// stripped. It cannot see a segment that opens on an interpolation
// (`· ${word}`), so a lower-case value passed in still gets through.
const MIDDOT_LOWER_RE = / · [a-z]|·<\/span>(?:\{" "\})?\s*[a-z]/g;
const MIDDOT_SCOPE = ["src/app/dashboard/", "src/components/dashboard/"];

// Blank out every region that can contain a shadcn-looking substring without
// being a utility class:
//   - comments, because a docstring may legitimately DISCUSS `bg-accent`
//     (new-match-wizard/styles.ts cites the DS spec by name in prose while its
//     code uses `bg-[#3B82F6]`)
//   - Tailwind arbitrary values and CSS custom-property names, because
//     `border-[var(--border-card)]` is a DS token, not `border-card`
//
// Each region is replaced by spaces of the SAME length, newlines kept, so the
// match index still maps to the right line in the original file. Replacing
// with a shorter literal silently reports every finding at the wrong line.
const blank = (m) => m.replace(/[^\n]/g, " ");
// Comments only. Checks 1, 3 and 5 match hex literals, and a hex quoted
// inside a comment — recording why a colour was retired, or citing the DS
// spec by name — is documentation, not drift. Blanking `[...]` here would be
// wrong for those checks: `bg-[#F0F0F0]` is exactly the off-palette hex they
// exist to catch, so only comments are stripped, not arbitrary values.
const blankComments = (text) =>
  text.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/\/\/[^\n]*/g, blank);
// Comments, Tailwind arbitrary values, and CSS custom-property names, for
// checks 4 and 6 — a Tailwind utility class hiding in a comment, an arbitrary
// value, or a --var name is not a real class either.
const stripNonUtilities = (text) =>
  blankComments(text)
    .replace(/\[[^\]]*\]/g, blank)
    .replace(/--[a-z0-9-]+/g, blank);

const norm = (h) => h.toUpperCase();
// Checks 9, 10 and the main walk each read every src file; read each once.
const sources = new Map();
const readSrc = (file) => {
  if (!sources.has(file)) sources.set(file, readFile(file, "utf8"));
  return sources.get(file);
};
const hexesIn = async (file) =>
  new Set(((await readFile(file, "utf8")).match(HEX_RE) ?? []).map(norm));

// ── Check 9 — a component no route reaches ─────────────────────────────────
// Follows imports (static and dynamic, `@/` and relative) from every file Next
// treats as an entry. A type-only import counts as reaching, so this can miss a
// file kept alive by its types, but it never reports a live one.
const ENTRY_RE =
  /^src\/(?:app\/.*(?:page|layout|route|loading|error|not-found|template|default|global-error|opengraph-image|sitemap|robots|icon|manifest)\.tsx?|proxy\.ts|instrumentation[^/]*\.ts)$/;
const IMPORT_RE = /(?:from|import)\s*\(?\s*["']([^"']+)["']/g;
function resolveImport(from, spec, files) {
  const base = spec.startsWith("@/")
    ? join(SRC, spec.slice(2))
    : spec.startsWith(".")
      ? join(dirname(from), spec)
      : null;
  if (!base) return null;
  for (const end of ["", ".tsx", ".ts", "/index.tsx", "/index.ts"])
    if (files.has(base + end)) return base + end;
  return null;
}
async function unreachableComponents(all) {
  const files = new Set(all);
  const seen = new Set();
  const stack = all.filter((f) => ENTRY_RE.test(f));
  while (stack.length) {
    const file = stack.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const m of (await readSrc(file)).matchAll(IMPORT_RE)) {
      const hit = resolveImport(file, m[1], files);
      if (hit) stack.push(hit);
    }
  }
  return all.filter(
    (f) =>
      f.startsWith("src/components/") && f.endsWith(".tsx") && !seen.has(f),
  );
}

// ── Check 10 — var() of a token nothing declares ────────────────────────────
// The declaration is dropped silently: admin outreach read `--ink-800`, which
// has never existed, in seven places.
const VAR_USE_RE = /var\(\s*(--[a-z][a-z0-9-]*)\s*\)/g;
const VAR_DEF_RE = /(--[a-z][a-z0-9-]*)\s*["'`\]]?\s*[:,]/g;
const VAR_NEXT_FONT_RE = /variable:\s*["'](--[a-z-]+)/g;

// ── Check 11 — a corner off the radius scale (dashboard and ui only) ───────
// `rounded-lg` and friends resolve through globals.css's own `--radius`, so
// here they are 10px and 14px, not the 8 and 12 the scale names. 1–3px stays:
// skeleton bars and chart marks are smaller than any step. Kbd's 3px and 5px
// are its specced geometry.
const RADIUS_SCOPE = [
  "src/app/dashboard/",
  "src/components/dashboard/",
  "src/components/ui/",
];
const RADIUS_RE =
  /(?<![\w-])rounded(?:-[trblse]{1,2})?-(?:\[(?:[4-9]|\d{2,})px\]|(?:sm|md|lg|xl|2xl)(?=[\s"'`]))/g;
const RADIUS_EXEMPT = new Set(["src/components/ui/kbd.tsx"]);

// ── Check 12 — a focus utility focus.css discards ──────────────────────────
// focus.css is unlayered, so these never paint. A shadow of the `--focus-ring` token
// agrees with it by value and is left alone.
const DEAD_FOCUS_RE =
  /(?<![\w-])focus-visible:(?:ring(?:-[^\s"'`]+)?|outline-(?!none)[^\s"'`]+|shadow-\[(?!var\(--focus-ring)[^\s"'`]+)/g;

async function walk(dir, out = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await walk(path, out);
    else if ([".ts", ".tsx", ".css"].includes(extname(entry.name)))
      out.push(path);
  }
  return out;
}

async function loadShadcnUtilities() {
  const text = await readFile(GLOBALS, "utf8");
  const names = [];
  for (const m of text.matchAll(THEME_ENTRY_RE))
    if (/^var\(--[a-z0-9-]+\)$/.test(m[2].trim())) names.push(m[1]);
  // No shadcn entries left means the layer is gone and there is nothing to
  // detect. A regex built from an empty alternation would instead match the
  // bare prefixes (`bg-`, `text-`, …) against the whole codebase — 1,020
  // findings at the exact moment the check finally succeeds.
  if (names.length === 0) return null;
  // Longest first, so `muted-foreground` wins over `muted` and the reported
  // match is the whole utility rather than its prefix.
  names.sort((a, b) => b.length - a.length);
  return new RegExp(
    String.raw`\b(?:${TW_PREFIXES})-(?:${names.join("|")})\b`,
    "g",
  );
}

const palette = await hexesIn(AUTHORITY);
if (palette.size === 0) {
  console.error(`${AUTHORITY}: no colours found — check the path`);
  process.exit(1);
}
const vizHues = new Set();
for (const t of TRANSCRIPTIONS)
  for (const h of await hexesIn(t)) vizHues.add(h);

// ── Grey notice bars: one per place ─────────────────────────────────────────
// A page may show one grey bar in any one place (primitives.md, Notice
// strips). Each bar used to decide alone whether to draw, so two could be up at
// once: Statistics, the wizard's file step and Edit match all did it. Where a
// place has several things to say they go through `NoticeSlot`, which draws the
// first. A script cannot see what is on screen together, so it counts: a new
// bar in any file changes that file's number here, and whoever changes it has
// read this first. `tests/one-grey-bar.spec.ts` renders the slots themselves.
const GREY_STRIP_RE =
  /\b(?:noteStripCls|NOTE_CLS)\b(?!\s*=)|rounded-\[var\(--radius-element\)\] bg-\[var\(--surface-subtle\)\] px-3 py-2\.5 text-\[11px\]/g;
const IMPORT_STATEMENT_RE = /^import\s[\s\S]*?\sfrom\s+"[^"]+";/gm;
const GREY_STRIPS = {
  "src/components/admin/admin-people-card.tsx": 1,
  "src/components/admin/uploads/resume-upload.tsx": 1,
  "src/components/dashboard/home-feed/plans-notice-strip.tsx": 1,
  // check-first-notice.tsx's own place while it loads: one or the other.
  "src/components/dashboard/loading/check-first-pending.tsx": 1,
  // SourceStepContent's import note while step 1 loads: one or the other.
  "src/components/dashboard/loading/upload-wizard-pending.tsx": 1,
  "src/components/dashboard/matches/match-actions/edit-match-dialog.tsx": 2,
  "src/components/dashboard/matches/match-detail/check-first-notice.tsx": 1,
  "src/components/dashboard/matches/match-detail/shots/watch-hint-notice.tsx": 1,
  "src/components/dashboard/matches/match-detail/statistics-view.tsx": 2,
  "src/components/dashboard/matches/new-match-wizard/DetailsStepContent.tsx": 1,
  "src/components/dashboard/matches/new-match-wizard/FileStepContent.tsx": 1,
  "src/components/dashboard/matches/new-match-wizard/ImportIdentityNotice.tsx": 1,
  "src/components/dashboard/matches/new-match-wizard/PendingTeamNote.tsx": 1,
  "src/components/dashboard/matches/new-match-wizard/ScoutingPlayers.tsx": 1,
  "src/components/dashboard/matches/new-match-wizard/SourceStepContent.tsx": 3,
  "src/components/dashboard/matches/new-match-wizard/TrimStepContent.tsx": 1,
  "src/components/dashboard/matches/new-match-wizard/UploadWizardSteps.tsx": 1,
  "src/components/dashboard/matches/new-match-wizard/WizardNotice.tsx": 1,
  "src/components/dashboard/matches/new-match-wizard/styles.ts": 1,
  "src/components/dashboard/matches/upload-keep-open-note.tsx": 1,
  "src/components/dashboard/schedule/event-line-drawer.tsx": 1,
  "src/components/dashboard/schedule/static/dual-build-step.tsx": 1,
  "src/components/dashboard/settings/personal-plan.tsx": 1,
  "src/components/dashboard/settings/plan-settings.tsx": 1,
};

const SHADCN_RE = await loadShadcnUtilities();
const findings = {
  hex: [],
  size: [],
  viz: [],
  shadcn: [],
  transcript: [],
  defaultPalette: [],
  youMarker: [],
  middotLower: [],
  unreachable: [],
  undefinedVar: [],
  radius: [],
  deadFocus: [],
  greyStrips: [],
};
const SKIP = new Set([AUTHORITY, ...TRANSCRIPTIONS]);
// Hex-literal checks (1 and 3) only — NOT the full per-file SKIP above, which
// would also hide a `@apply border-border` or `bg-blue-600` regression inside
// these same files from checks 4 and 6. See the comment on
// CSS_TOKEN_DEFINITIONS for why a definition file is exempt from "is this hex
// off-palette" but not from "is this a utility class we don't own".
const HEX_CHECK_EXEMPT = new Set([...HEX_EXEMPT, ...CSS_TOKEN_DEFINITIONS]);

// Check 5 — the transcriptions must agree with the authority.
for (const file of TRANSCRIPTIONS) {
  const text = blankComments(await readSrc(file));
  for (const m of text.matchAll(HEX_RE)) {
    const hex = norm(m[0]);
    if (palette.has(hex)) continue;
    const line = text.slice(0, m.index).split("\n").length;
    findings.transcript.push(`${file}:${line}  ${hex}`);
  }
}

const ALL_FILES = (await walk(SRC)).sort();
findings.unreachable.push(...(await unreachableComponents(ALL_FILES)));

const declared = new Set();
for (const file of ALL_FILES) {
  const text = blankComments(await readSrc(file));
  for (const re of [VAR_DEF_RE, VAR_NEXT_FONT_RE])
    for (const m of text.matchAll(re)) declared.add(m[1]);
}

for (const file of ALL_FILES) {
  if (SKIP.has(file)) continue;
  const text = await readSrc(file);
  // Comment-stripped once, reused by checks 1, 3 and 7 below — a hex quoted in
  // prose (explaining why a colour was retired, or naming the DS spec) is
  // documentation, not drift. blankComments preserves length and newlines,
  // so lineOf still maps to the right line either way.
  const hexText = blankComments(text);
  const lineOf = (i) => text.slice(0, i).split("\n").length;
  const allowedHere = new Set((ALLOWED_HEX[file] ?? []).map(norm));

  if (!HEX_CHECK_EXEMPT.has(file))
    for (const m of hexText.matchAll(HEX_RE)) {
      const hex = norm(m[0]);
      if (palette.has(hex) || allowedHere.has(hex)) continue;
      findings.hex.push(`${file}:${lineOf(m.index)}  ${hex}`);
    }

  for (const m of text.matchAll(TEXT_PX_RE))
    if (!TYPE_SCALE.has(Number(m[1])))
      findings.size.push(`${file}:${lineOf(m.index)}  ${m[0]}`);

  // data-viz.ts:20 — "Do not inline a raw hex in a component." The rule is
  // about VIZ HUES, so membership in the viz set is what makes a colour prop a
  // finding; a chrome grey on an SVG stroke is check 1's business.
  //
  // There is deliberately no "but the file imports data-viz" exemption. A file
  // that imports it correctly writes `fill={VIZ_BLUE}` and has no literal to
  // match, so the exemption could only ever hide a file that imports the
  // module AND inlines a hue anyway — which is the violation, not an excuse.
  if (!HEX_CHECK_EXEMPT.has(file))
    for (const m of hexText.matchAll(COLOR_PROP_RE)) {
      const hex = norm(m[1]);
      if (!vizHues.has(hex) || allowedHere.has(hex)) continue;
      findings.viz.push(`${file}:${lineOf(m.index)}  ${hex}`);
    }

  // Checks 4 and 6 both hunt for a Tailwind utility class hiding somewhere
  // that isn't a comment, an arbitrary value, or a CSS custom-property name —
  // strip once, share the result. This is also what makes `@apply
  // bg-blue-600` inside a stylesheet count the same as `bg-blue-600` in a
  // component: `stripNonUtilities` only blanks comments/`[...]`/`--vars`, so
  // the class name inside an `@apply` line survives untouched.
  const stripped = stripNonUtilities(text);

  if (SHADCN_RE)
    for (const m of stripped.matchAll(SHADCN_RE))
      findings.shadcn.push(`${file}:${lineOf(m.index)}  ${m[0]}`);

  for (const m of stripped.matchAll(DEFAULT_PALETTE_RE))
    findings.defaultPalette.push(`${file}:${lineOf(m.index)}  ${m[0]}`);

  for (const m of hexText.matchAll(VAR_USE_RE))
    if (
      !declared.has(m[1]) &&
      !/^--(?:tw|radix|color-white|color-black)/.test(m[1])
    )
      findings.undefinedVar.push(`${file}:${lineOf(m.index)}  ${m[1]}`);

  if (
    RADIUS_SCOPE.some((dir) => file.startsWith(dir)) &&
    !RADIUS_EXEMPT.has(file)
  )
    for (const m of hexText.matchAll(RADIUS_RE))
      findings.radius.push(`${file}:${lineOf(m.index)}  ${m[0]}`);

  for (const m of hexText.matchAll(DEAD_FOCUS_RE))
    findings.deadFocus.push(`${file}:${lineOf(m.index)}  ${m[0]}`);

  if (!file.startsWith("src/app/design/")) {
    const code = hexText.replace(IMPORT_STATEMENT_RE, "");
    const bars = code.match(GREY_STRIP_RE)?.length ?? 0;
    const known = GREY_STRIPS[file] ?? 0;
    if (bars !== known)
      findings.greyStrips.push(`${file}  ${bars} grey bars, ${known} listed`);
  }

  if (extname(file) === ".tsx" && !YOU_MARKER_EXEMPT.has(file))
    for (const m of hexText.matchAll(YOU_MARKER_RE))
      findings.youMarker.push(`${file}:${lineOf(m.index)}  ${m[0].trim()}`);

  if (MIDDOT_SCOPE.some((dir) => file.startsWith(dir)))
    for (const m of hexText.matchAll(MIDDOT_LOWER_RE))
      findings.middotLower.push(
        `${file}:${lineOf(m.index)}  ${text.split("\n")[lineOf(m.index) - 1].trim().slice(0, 90)}`,
      );
}

// ── Seeds. Lower these as tasks clear drift; never raise one. ───────────────
const CHECKS = [
  {
    key: "hex",
    // The one survivor was review-rows.tsx's #3F8A39 — a readable success ink
    // on a success tint, a role SKILL.md's colour table never named. T9
    // deleted the file (the admin claims console it belonged to was replaced
    // by Teams/Requests), taking the hex with it, so the seed drops to 0.
    // adv-field.ts used to be a second survivor — a hex quoted in PROSE,
    // explaining why that value is NOT tokenized — until checks 1/3/5 started
    // stripping comments before matching, the same way checks 4/6 already did.
    seed: 0,
    label: "off-palette hex",
    fix: "resolve to the token it duplicates, or promote a real role to colors.css",
  },
  {
    key: "size",
    // 5 → 4: report-insight-card.tsx's claim moved from design 04 F2's
    // off-scale `text-[15px]` to the scale's `.text-title` (16px) when the
    // card was re-laid out on 2026-09-16 (spec › Decisions 5). 4 → 3: the
    // team player profile's retired cards took one with them (2026-11-09).
    seed: 3,
    label: "off-scale text-[Npx]",
    fix: "snap to the SKILL.md type scale, or add the missing step to it",
  },
  {
    key: "viz",
    seed: 0,
    label: "inlined viz hue",
    fix: "import the named export from lib/design/data-viz.ts (see its header)",
  },
  {
    key: "shadcn",
    seed: 0,
    label: "shadcn token utility",
    fix: "use the DS variable — --ink-*, --surface-*, --blue*",
  },
  {
    key: "defaultPalette",
    seed: 0,
    label: "Tailwind default-palette class",
    fix: "swap for the DS token that plays the same role — --ink-*, --blue*, --surface-*",
  },
  {
    key: "transcript",
    seed: 0,
    label: "transcription drift from colors.css",
    fix: "align the module to colors.css, or add the role to colors.css if it is real",
  },
  {
    key: "youMarker",
    seed: 0,
    label: "hand-drawn You marker",
    fix: "render <YouPill /> from components/ui/you-pill.tsx",
  },
  {
    key: "middotLower",
    // Both are a recorded decision to KEEP lower case — "Resets Oct 1 · in 18
    // days" (settings/teams/program-hours-summary.tsx and its skeleton in
    // loading/settings-pending.tsx), where the second segment is the tail of
    // the first and a capital reads as a new claim. 19 → 2 on 2026-09-30, when
    // the 17 this check found after the sweep were capitalised.
    seed: 2,
    label: "lower-case middot segment",
    fix: "capitalise the first letter after the middot (sentence case per segment)",
  },
  {
    key: "unreachable",
    // Kept on purpose: court-tile.tsx (drawn by two browser specs),
    // dual-sheet.tsx (the schedule, held behind SCHEDULE_ENABLED), and three
    // admin files outside the 2026-11-30 audit.
    seed: 5,
    label: "component no route reaches",
    fix: "delete it, or import it where it belongs",
  },
  {
    key: "undefinedVar",
    seed: 0,
    label: "var() of an undeclared token",
    fix: "name a token that exists in src/styles/design-system/",
  },
  {
    key: "radius",
    seed: 0,
    label: "corner off the radius scale",
    fix: "use a --radius-* token: cell, button, element, dropdown or card",
  },
  {
    key: "deadFocus",
    seed: 0,
    label: "focus utility focus.css discards",
    fix: "change the ring through --focus-ring (focus.css, Scopes)",
  },
  {
    key: "greyStrips",
    seed: 0,
    label: "file whose grey notice bars changed",
    fix: "one grey bar per place: if this place can already show one, add the new note to its NoticeSlot (components/ui/notice-slot.tsx) and to tests/one-grey-bar.spec.ts; then set the file's number in GREY_STRIPS",
  },
];

const verbose = process.argv.includes("--verbose");
let failed = false;

for (const { key, seed, label, fix } of CHECKS) {
  const n = findings[key].length;
  console.log(`${n === seed ? "ok  " : "FAIL"} ${label}: ${n} (seed ${seed})`);
  if (n > seed) {
    failed = true;
    console.log(`     ${n - seed} new since the seed. Fix: ${fix}`);
  } else if (n < seed) {
    failed = true;
    console.log(
      `     seed is stale — lower it to ${n} in scripts/check-design-drift.mjs`,
    );
  }
  if (verbose || n > seed)
    for (const hit of findings[key].slice(0, verbose ? Infinity : 20))
      console.log(`       ${hit}`);
}

process.exit(failed ? 1 : 0);
