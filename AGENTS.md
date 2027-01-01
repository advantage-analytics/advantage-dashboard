# AGENTS.md

Guidance for coding agents working in this repository — Claude Code, Codex and
Gemini all read this file. There is deliberately no `CLAUDE.md`: Claude Code
reads `AGENTS.md` directly when no `CLAUDE.md` exists (v2.1.277+), and
`GEMINI.md` is a symlink to this file, so there is exactly ONE copy to keep
current. Don't add a `CLAUDE.md` — when one exists Claude Code reads it _instead
of_ this file, so it would need an `@AGENTS.md` import to stay in sync. Personal
overrides belong in `~/.claude/CLAUDE.md`; a project `CLAUDE.local.md` has the
same shadowing effect, so set "Project instructions" to
`claude-md-and-agents-md` in `/config` if you use one.

It also hosts the `nextjs-agent-rules` block that `next dev` maintains. Because
this file carries that block, `next dev` leaves other files alone (see
`node_modules/next/dist/server/lib/generate-agent-files.js`).

## Project Overview

Advantage Analytics is a tennis analytics platform. Athletes upload match **video**
(processed by a third-party vendor) or **SwingVision .xlsx** exports and get statistics,
court visualizations and AI match commentary. Next.js 16 (App Router), Supabase,
Tailwind v4, deployed on Vercel.

## Commands

```bash
npm run dev          # Dev server on :3000 (Turbopack is the Next 16 default)
npm run build        # Production build
npm run lint         # ESLint (flat config)
npm run test         # Playwright — specs live in tests/
npm run format       # Prettier (writes). `format:check` is what CI runs
npm run typecheck    # tsc --noEmit
npm run map          # Regenerate MAP.md's route table
```

Live-DB specs (`tests/fixtures/live-db.ts`) skip against the production project
(`pouxujkhtbvkdwbzfvka`) unless `LIVE_DB_ALLOW_PROD=1`, and run serially under a
machine-wide lock (`tests/fixtures/live-db-lock.ts`) — a 2026-09-23 incident had
parallel gate runs from several worktrees saturate prod auth until sign-in broke
for real users. Never set the opt-in in a gate or loop, and never raise the auth
rate limit. To point live specs at another project, export
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and
`SUPABASE_SERVICE_ROLE_KEY` in the shell — these take precedence over
`.env.local` — and make sure all three name the same project.

## Architecture

**[`MAP.md`](MAP.md) is the code directory** — routes, source layout and the data
layer in one place. Read it before searching for a file, and use the `trace-route`
skill before editing any dashboard UI: several components share a name across
different routes, and picking by filename edits a page nobody was looking at.

### Workspaces — read this before any dashboard work

Every dashboard query runs inside a **workspace**, resolved once per request by
`getWorkspaceContext()` (`src/lib/workspace/active-workspace-server.ts`) in
`src/app/dashboard/layout.tsx`. Two kinds, with different navigation because they are
different products:

- **personal** — one player's own matches; role is always `owner`
- **team** — a collegiate program with members, roles (`owner|coach|staff|player`) and a
  shared monthly video budget

A user may hold several, so this is a switcher, never a flag on the user row. Membership
lives in `program_members`, _not_ `users.role` (nullable free text, nothing validates it).
`src/lib/workspace/types.ts`'s doc comments are the spec.

### Routes

Full table in [`MAP.md`](MAP.md). Three things it does not tell you:

- Session refresh runs in **`src/proxy.ts`**, Next 16's replacement for the
  `middleware` file convention. It refreshes only and deliberately does **not**
  redirect — route protection lives in the Server Component layouts that own each
  area (`dashboard/`, `dashboard/team/`, `admin/`), next to the workspace and role
  lookup it depends on. Webhook and cron routes are excluded from the matcher on
  purpose.
- `/dashboard/statistics` and `/dashboard/team/statistics` render
  `ComingSoonPage`. Their shape is not settled, so there is no implementation
  behind them to revive — the loaders in `opponents-server.ts` are the exception
  and are live elsewhere.
- `/dashboard/opponents` is built in both workspaces: personal lists the player's own
  opponents (`personal-opponents-server.ts`), team the opponent players the program has
  faced (`team-opponents-server.ts`). A row in either opens that opponent's profile.
- `/dashboard/team/schedule` is the opposite case: it renders `ComingSoonPage`
  while `SCHEDULE_ENABLED` (`src/lib/schedule/availability.ts`) is off, but the
  whole schedule is built and kept behind it. Its sub-routes redirect to the stub
  and every link into it is gated; that file says how to turn it back on.
- `/request-access` is a `next.config.ts` redirect to the landing page form, not a page.

### Data flow

Server Components fetch through the Supabase server client and pass props down; client
components (`"use client"`) own UI state and use the browser client. Three client
factories in `src/lib/supabase/`: `server.ts` (cookies), `client.ts` (browser),
`admin.ts` (service role, bypasses RLS). All user data is RLS-scoped.

Server-side loaders live in `src/lib/data/*-server.ts`. Key tables: `matches`,
`match_stats`, `points`, `shots`, `users`, `programs`, `program_members`,
`program_claims`, `program_events`, `processing_jobs`, `processing_usage`. The
`match_stats_with_percentages` view adds computed percentages. Schema: the **live
database is the only source of truth** — verify via the Supabase MCP (`list_tables`,
`execute_sql`). `supabase/migrations/` runs roughly 100 migrations behind it.

**`matches.date` is a calendar day, not a moment.** The column is a `timestamptz`, but
every writer stores the day the user picked in the value's UTC date part and the time
beside it means nothing. Read it only through `src/lib/data/match-day.ts` — `matchDay()`
for the `YYYY-MM-DD`, the `formatMatchDay*` helpers for a label, `compareMatchDays()` to
sort. Never `new Date(match.date)` followed by local getters or a `toLocaleDateString()`
without `timeZone: "UTC"`: that prints the day before for anyone west of Greenwich, and a
different day on the server than in the browser. `shortDate()` and `formatShortDate()`
are for real moments (`created_at`, a job's `updated_at`).
`tests/match-day-readers.spec.ts` fails the build when a match-date reader goes back.

**A scouting match (`matches.scouting`) seats no roster player.** Staff upload film
of two opponent players, so `player1_id`, `player2_id` and `event_entry_id` are null
(`matches_scouting_shape`), and so is `opponent_player_id`, which stays a played
match's column. Seat one lives in `scouted_player1_id` / `player1_program_id` /
`player1_school`, seat two in `scouted_player2_id` and the `opponent_program_id` /
`opponent_school` pair. **Each team owns the players it scouts**: both ids point at
`scouted_players` (`20261129090000_scouted_players.sql`), one row per scouting team
per player, read by that team's owner, coach and staff and by nobody else: not its
players, not another team scouting the same person, not the player's own school. A
match seats only rows of its own `program_id` (a composite foreign key plus a
trigger, for every caller). Writes go through `record_scouted_player()` (the wizard,
one call per named seat, converging on school plus name) and `set_scouted_lineup()`;
`scouted_player()` is the profile's read of that row. Never route a scouting seat through
`contribute_opponent_player()` or `program_players`. A meeting's opponent and a film
seat therefore share no id: the team Opponents page joins them by school plus
normalised name (`facedRowFor`, `src/lib/data/team-opponents.ts`), and never joins
the same name at two different known schools.
`can_read_match()` states the access rule: scouting rows are readable only by the
program's owner, coach and staff (a personal scouting row by its creator alone). The
`matches` SELECT policy and `visible_match_ids()` write the same rule inline, because a
per-row function call made every matches read ~35× slower
(`20261128120000_scouting_review_fixes.sql`), and `ask.my_matches()` /
`ask.my_match_ids()` repeat its scouting branch too. Change all five together;
`tests/database/scouting.test.mjs` checks they agree. It is counted nowhere a record is counted: gate on `countsTowardRecord()` / `isScoutingMatch()`
(`src/lib/matches/match-type.ts`). The profile is `/dashboard/opponents/[playerId]`, which EVERY team opponent has
(`opponent-profile-server.ts`): the roster profile's layout over their meetings plus,
for staff, film. Every figure there, the Record included, is the opponent's own from
their seat, so it reads 2-3 where the Opponents table prints the team's 3-2.
A personal workspace has the same page over the viewer's own matches
(`personal-opponent-profile-server.ts`): each side is the seat across from the one
`viewerSide()` gives the viewer, so it can be seat one. Scouting does not count toward
setup progress.

Edge functions in `supabase/functions/`: `process-match` (parses uploaded .xlsx
asynchronously — upload returns immediately) and `generate-insights`.

### Match detail

`matches/[matchId]` is a **single page with no sub-routes**; sections are scroll anchors.
`layout.tsx` and `page.tsx` both call `getMatchDetailData()`
(`src/lib/data/match-detail-server.ts`), wrapped in React `cache()` so the two share one
fetch. The layout puts the result in `MatchDataProvider`; deep client components read it
via `useMatchData()` instead of prop-drilling. `page.tsx` short-circuits to the hero +
`MatchAnalysisProgress` while a match is still analysing — otherwise every stat section
draws zeroes, and an empty serve chart reads as "you hit no serves".

### Upload pipeline

SwingVision .xlsx → `SwingVisionValidator` → `SwingVisionParser` → `match-data` bucket →
`process-match` extracts points/shots. Code in `src/lib/services/upload/`; the provider
strategy pattern is how new sources get added.

The wizard is a full page at `/dashboard/matches/new`, not a dialog. Step order branches
on provider kind — import providers run Provider → Match → Confirm, processing providers
insert a Video step (`STEP_ORDER_BY_KIND` in the subtree's `types.ts`). `DashboardShell`
clears upload localStorage when the path leaves `/dashboard/matches/new`.

### Video analysis (Advantage Intelligence)

A working pipeline carries real athlete video to a third-party vendor and back:
browser → **Azure Blob** → vendor → webhook → results JSON + trimmed video. It has
processed a real full-length match.

**IMPORTANT: before changing any dashboard UI, read
[`docs/ui-revamp-guardrails.md`](docs/ui-revamp-guardrails.md).** It lists what must not
be touched and the three wizard inputs that — when wrong — attribute every statistic to
the wrong player with nothing looking broken on screen.
[`docs/README.md`](docs/README.md) indexes the rest and marks which docs are current
state vs. point-in-time.

The provider is **"Advantage Intelligence"** in every user-visible string. `splitstep` is
internal naming only.

**No `derivation_failed` blockers (product decision, 2026-10-17).** Once the vendor returns
results, the match is always published: every point and shot the vendor found is shown,
even when it is wrong. Never add a refusal to `src/lib/services/splitstep/derivation/` or
`derive-and-publish.ts`. Where the data is unreadable, guess it (`winner_guessed`), fold
it into the nearest game (rallies before the first set score join the opening game,
`leadingUnscoredRallies`), or flag it for review, and leave `Reconciliation.ok` false so
nothing reads the result as verified. Never drop a rally: assume it was a point. When an
existing refusal fires on a real job, replace it the same way. Job c349e3d4 was refused
over its first point, which the score stream had not read yet. **One exception
(2026-12-31):** a video whose camera angle left the players untrackable
(`camera-check.ts`: the vendor's player score under 0.2) publishes nothing and asks for a
new recording. It judges the recording, not the derivation; add no other.

**Match thumbnails.** A list row shows a match's video as a stored still, never by
opening the video. `matches.video_thumbnail_key` holds an object key
(`thumbnails/{matchId}/{uuid}.jpg`, Azure video container); the browser captures the
frame during upload (`src/lib/video/capture-thumbnail.ts`) and loaders sign URLs in one
pass with `signMatchThumbnails()` (`src/lib/data/match-thumbnails-server.ts`), only for
rows the caller's own client returned. The column is writable by the match's creator, so
a key is signed or deleted only after `isThumbnailKeyFor()` passes.

### LLM and email

`getLLMStream()` (`src/lib/llm/adapter.ts`) streams for `/api/home-insight` and
`/api/team-insight`; `LLM_PROVIDER=anthropic|openai`, SDKs dynamically imported, mock
mode with no key (`docs/llm-setup.md`). `openai` is a misnomer: it drives the OpenAI SDK
against Gemini (`gemini-3.5-flash-lite`), and production runs it. `/api/ask` also streams through `getLLMStream()`, runs model-written SQL only through `ask_run_query` / `ask_run_team_query` as role `ask_reader`, and the model never types a number: every figure is a cell reference the server substitutes. Those two functions and `ask_release_question` are server-only — `EXECUTE` is granted to `service_role` alone, because a signed-in user could otherwise call them from the browser with any SELECT and skip the SQL guard (`sql-guard.ts`) the route runs first. So the route calls exactly those three with the service key, passing its own `auth.getUser()` id as `p_viewer` / `p_user_id`; `src/lib/services/ask/database.ts` is the one place Ask uses the service role (three function calls, no table access — do not add to it), and every other Ask call still runs as the signed-in user. `/api/mcp` ([`docs/ask-mcp-connector.md`](docs/ask-mcp-connector.md)) is the same boundary for a player's own Claude: a Supabase OAuth access token verified per request (`src/lib/supabase/bearer.ts`), `createAskDatabase()` with that user pinned, and the twelve tools in `src/lib/services/mcp/server.ts` — never a fourth service-role call. Its two writes (`update_match`, `prepare_video_upload`) call `ask_patch_match` / `ask_seed_match_draft` as the user, not the service role; a new user-side RPC there must also join the `client_id` write guard's allowlist (`tests/mcp-auth.spec.ts` fails until it does).

Match-report insights come from the `generate-insights` edge function (Gemini,
`GEMINI_KEY`, model in its `GEMINI_MODEL` constant — `gemini-3.5-flash`, since
2.5-flash is refused to new keys; JSON `responseSchema`, and no sampling parameters or
`thinkingBudget` — Gemini is retiring both and will answer them with a 400). The summary
voice is settled: **2–3 sentences under 350 characters**, spoken to the player, the first
sentence the single takeaway, key percentages quoted inline, no greeting, headers or
bullet lists. A 4–5 sentence / 600-character version (`b317a1fe`, reverted) read wordier
and dropped the statistics — don't lengthen it without sampling live output first.
`tests/generate-insights-prompt.spec.ts` pins the wording. The function runs from what is
deployed, not from git: a prompt change needs `deploy_edge_function` too. Deploy every Edge
Function with `verify_jwt: false`: user tokens are ES256-signed and the gateway's check
only knows the legacy secret, so leaving it on refuses every signed-in caller (each
function authorises callers itself; `supabase/config.toml` pins the setting).

Each summary is written twice: `summary` speaks to the player ("You won…"), and
`observer_summary` says the same thing about them with `[PLAYER]` / `[OPPONENT]` tokens
the app fills with the match's names. Only the player the report is turned to reads
"you"; a coach, a teammate, an admin and every share-link reader get the observer voice.
`src/lib/data/insight-voice.ts` is the one place that picks, keyed on `match.viewerIsYou`
— never show `summary` to a reader without going through it.

Product mail renders through `src/lib/services/email/shell.ts` and sends via Resend;
auth mail is Supabase's own, in `supabase/email-templates/*.html`. `shell.ts` is a
hand-copy of that markup — change one and you must change the other. Read
[`docs/email-system.md`](docs/email-system.md) before writing a template or wiring a send.

## Design System

**IMPORTANT: read `.skills/advantage-analytics-design/SKILL.md` before building any UI.**
It is deliberately short — brand, principles, the banned-pattern list, the
primitive-construction rule — plus a routing table into `reference/` (`foundations`,
`components`, `empty-and-loading`, `chrome`, `tables`, `primitives`, `home-recipes`,
`settings`, `focus`). Read SKILL.md first, then only the reference files your surface
needs — never a reference file in isolation, since SKILL.md carries the precedence rule.
Tokens live in `src/styles/design-system/`, imported by `globals.css`. `DESIGN.md` records
v2 provenance and what was deliberately deferred (dark mode, v2 shadows). Primary buttons
come from `advButton()` (`src/lib/ui/adv-button.ts`) — don't hand-roll a near-miss.
Re-sync from the v3 Claude Design project's `CHANGELOG.md` via DesignSync, not the web:
route each round to the file that owns the topic and `grep -rn` the skill directory
first, since a rule may be printed in more than one place. It never changes a token value.

## Task queues and the feature pipeline

Each branch has its own queue at `.claude/tasks/<branch-slug>.md` (`/` → `-`), so task
files never conflict. `/task-add` appends; `/task-next` runs one task in a gated subagent
and commits it. `/pr-check` is the branch gate; its Stage 3b opens every changed page in a
headless browser at 1440, 1024 and 768 wide (390 too where the phone gate lets a phone in; sideways scrolling fails it) as the `EYES_ON_*` verifier account (`.env.example`) and has a fresh
`ui-verifier` agent judge the screens — unset credentials make a UI branch `not-ready`. Its Stage 3c measures the
changed pages against the base in production builds (`scripts/speed/`): a filter click that
renders the page on the server again, or a rise in database requests, fails the gate. `/pr-ready` wraps it: gate, fix what it flags, re-gate, push, open one PR (a draft when not ready). The staged ICM pipeline in `work/<slug>/` (`/feature-new`,
`/feature-next`) sits in front of the same queue — rules in `.claude/pipeline/CONTEXT.md`,
spec in `docs/superpowers/specs/2026-08-30-icm-feature-pipeline-design.md`. Everything
else about them lives in each skill's own SKILL.md and in the queue file's header.

**Which one to use.** Three paths, not two. The first is the one nothing else here
documents, which is what makes it easy not to weigh at all:

- **Just do it, in session** — a change you can describe and finish in one sitting,
  whose diff you are going to read yourself anyway. Not worth a commit of queue
  ceremony for a one-liner already in front of you.
- **`/task-add`** when you know what to build and want it gated and off your hands,
  even several tasks. It turns raw intent into sized, routed tasks with `done when:`
  criteria, and `/task-next` runs each on its own model in its own context. The right
  default for anything you would otherwise hand to a subagent, and for anything
  dictated from a phone.
- **`/feature-new`** only when the approach is undecided or the feature wants a brief
  and design you can edit first; it adds design alternatives, a human gate per stage,
  a success-criteria check at review and landing as a PR, at seven invocations.

Both boundaries have a tell after the fact. A feature whose stages all finish in one
sitting probably wanted `/task-add`; a task you amend twice in the confirmation step
probably wanted `/feature-new`.

Two rules you need _before_ invoking any of them:

- **IMPORTANT: never present `/task-next`, `/task-add`, `/pr-check`, `/pr-ready` or `/feature-next`
  inside a ```bash fence.** The app renders a fenced shell block as a Run button, and
  running one there fails with `command not found`.
- **Never drive them with `/loop <command>`** — a scheduled fire cannot invoke a skill
  that sets `disable-model-invocation`. To drain a queue, loop a plain-text instruction:
  `/loop Read .claude/skills/task-next/SKILL.md and follow it exactly — run one task from
this branch's queue, then stop.`

## Conventions

- **A layout change is the user's call, never a side effect.** Moving, adding or removing
  a block on a page (reordering a step, a new row or callout, a renamed section) needs
  the user to have asked for that layout, not just for the copy, fix or analytics around
  it. A brief that implies one (e.g. "add guidance before the file picker") is not
  enough on its own: show a before/after screenshot of the real component (a `/design`
  harness counts) and get a yes before you commit it. Unattended runs (scheduled tasks,
  routines, auto-fix PRs) never change layout. They put a suggested change in the PR or
  report as before/after screenshots and leave it unmerged. PR #759 moved the upload
  wizard's requirements above the drop zone and added a PlaySight/CIZR note this way;
  it was reverted. Don't name third-party camera apps (PlaySight, CIZR) in the wizard or
  its refusals; `tests/video-requirements-panel.spec.ts` pins both.
- **Every branch and PR targets `splitstep-integration`**, never `main`. `main` is
  production and only ever takes `splitstep-integration` whole; the `base-guard` check
  fails any other PR into it. If a tool reports `main` as the default branch, the clone's
  `origin/HEAD` is stale: `git remote set-head origin splitstep-integration`.
- **The release PR keeps itself current.** `.github/workflows/release-pr.yml` opens a draft
  `splitstep-integration` → `main` PR and lists in it what is waiting and what to look at
  first. It never merges: run `/pr-check full`, write the verdict below its block, mark it
  ready, and merge only when the user says so. Don't open a second one by hand.
- `MAP.md` is generated — run `npm run map` after adding a route, or `npm test` fails.
- **Vercel previews are opt-in**: only `main` and `splitstep-integration` build on
  push; a `[preview]` tag in the commit message builds any other branch (only when the
  user asks). A "Canceled" Vercel check on a PR is expected, not a failure.
- Never hand-format `supabase/migrations/` or `src/styles/design-system/colors.css`.
  `.prettierignore` documents every exclusion and why.
- **New database functions are not executable signed out by default** (since
  `20261001184305_function_default_privileges_no_anon`). A function a migration creates
  in `public` goes to `authenticated` and `service_role` only; one meant to be public
  must `grant execute on function … to anon` in its own migration. Outside `public` it
  gets no grant beyond its owner, so add one for any role that calls it directly. A
  `drop` + `create` resets grants to this default — re-grant `anon` where it was
  deliberate (`search_programs`, `program_public_status`).
- No global state library — Context + server-side fetching only.
- API routes answer refusals as `{ error, code?, detail? }` through `errorResponse()` /
  `jsonResponse()` in `src/lib/services/match-video/http.ts`: `error` is the sentence
  clients show, `code` the slug they branch on, and `detail` is dropped in production.
  Convert a hand-rolled route when you next touch it, never in bulk.
- `@azure/storage-blob` signs vendor SAS URLs and **must never reach a client bundle**;
  it, `exceljs` and the LLM SDKs are `serverExternalPackages` in `next.config.ts`.

## Environment

Copy `.env.example` to `.env.local` — it documents every variable, which are optional,
and what leaving one unset actually does. Only the three Supabase keys plus
`NEXT_PUBLIC_SITE_URL` are needed to boot. In an agent worktree,
`.worktreeinclude` has Claude Code copy it in when the worktree is created, and
`.claude/hooks/bootstrap-worktree.sh` symlinks it from the main checkout when
that did not happen.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
