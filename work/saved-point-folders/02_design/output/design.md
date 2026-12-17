# Design — playlists (workspace: saved-point folders)

Input: `01_brief/output/brief.md` and `../references/coach-calls-synthesis.md`
(five coach calls). Live schema verified 2026-11-17 (Supabase,
`information_schema` + `pg_policies` + function definitions).

**This is the third version, settled with Cj on the design canvas between
2026-12-05 and 2026-12-15.** It replaces the earlier design (playlists across
matches, their own page and sidebar item, a reel player, draft and sent
states). The canvas is the visual source:
https://claude.ai/artifact/FPen29LZvTVrUJyeig1gAb, page "Match rail and
permissions", row "Final screens" (17 boards, numbered as referenced below).

## What it is

A coach picks points from one match, gives the set a name, and players watch
just those points with the coach's notes beside them. Players in the team see
it in the app; people outside get the match's share link, opened on that
playlist.

## Approaches considered

### A. Grow `point_tags` into playlists

Rejected in the first version and still rejected: tags are a per-workspace
vocabulary applied across many points, a playlist is a curated set. Tags are
now being removed from the point card altogether (see Decisions).

### B. Playlists across matches, with their own page (the first two versions)

`point_playlists` scoped to a program, items with a position, a
`/dashboard/team/playlists` route, a player that switches between match
videos, draft and sent states, an email. **Dropped.** The coach calls describe
points from one match every time a coach gave a concrete example (UGA, Horacio,
Babson); the cross-match "library" wording came from Cj on the Brandeis call.
The cross-match player was the hardest engineering in the design.

### C. A playlist inside one match (chosen)

A playlist belongs to a match and is a view of that match's Video tab. The tab
already plays a named set of points (`lib/match-video/point-set.ts`, `?pn=`),
so there is no new player and no new page. It also works in a personal
workspace, because nothing depends on a roster player or a program.

**Cost:** "everything Jordan did on his backhand this month" is one playlist
per match. Items store points, so lifting the one-match limit later does not
mean redoing the data.

## Decisions

| # | Decision |
| --- | --- |
| 1 | **One match per playlist.** No separate playlist page, no sidebar item, no cross-match player. |
| 2 | **Playlists live under Video in the match rail**: All points, each playlist, New playlist (board 3). |
| 3 | **Players always get the video, every point and every filter, Advanced included** (board 8). No eye on Video or All points. Filtering only changes which points play, so it is never hidden. |
| 4 | **Each playlist has an eye.** A new playlist is hidden from players until the coach turns it on. This replaces draft and sent. |
| 5 | **Statistics and Visualizations follow a team setting**, with a quiet per-match override in the rail (board 4). Hidden by the team: the tab does not appear for players. Hidden on one match only: it shows a lock (boards 7, 7b). |
| 6 | **Hiding is on the player's screen only**, not enforced in the database (Cj's call, 2026-12-14). See Known limits. |
| 7 | **The same view for a signed-in player and a link viewer.** Players are in the team workspace; this is not a link-first design. |
| 8 | **Notes are the existing point notes, as a chat under the point.** No tabs. Players can reply. A playlist also has one note of its own, shown before a point plays (boards 3d, 3e). |
| 9 | **A link shows the coach's notes only**, not players' replies, and has no reply box (board 9). |
| 10 | **Sharing stays the Share button's job.** No Copy link on the playlist. Share gains a hold choice, an optional Statistics tick and "Open on this playlist" (boards 5, 6). |
| 11 | **Rename and Delete sit on the playlist's row in the rail.** The strip above the video is a label, plus a link back to the playlist note. |
| 12 | **Points play in match order.** No drag-to-reorder. |
| 13 | **Tags come off the point card.** Playlists replace them. Notes and bookmarks stay. (3 tags and 1 use existed in production on 2026-12-14.) |
| 14 | **No row numbers, no progress bar or stepper.** |
| 15 | **Serve-only and stroke-only slow-motion clips** (Horacio) are a separate, later feature. |

## Chosen design

### Architecture

```
Match report  /dashboard/matches/[matchId]?tab=film[&pl=<playlistId>]
 ├─ rail: Statistics · Visualizations · Video
 │          └─ All points · <playlist>… · New playlist      (eyes, row menu)
 ├─ Video tab: player · point list (the playlist's points) · This point card
 ├─ Share (rail foot): who can open it · what a link shows · open on a playlist
 └─ strip: "Playlist · <name> · 9 of 87 points · Playlist note"

Public link  /m/[token][?pl=<playlistId>]     same Video tab, read-only
Settings › Teams › Policies                   two new rows
```

Reads and writes in the app run as the signed-in user under RLS. The public
link keeps its existing service-role loader (`match-share-server.ts`).

### Data model

```sql
create table public.match_playlists (
  id                 uuid primary key default gen_random_uuid(),
  match_id           uuid not null references public.matches(id) on delete cascade,
  name               text not null check (char_length(btrim(name)) between 1 and 60),
  note               text check (note is null or char_length(btrim(note)) <= 600),
  visible_to_players boolean not null default false,
  created_by         uuid default auth.uid() references auth.users(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index on public.match_playlists (match_id);
create index on public.match_playlists (created_by);

create table public.match_playlist_items (
  playlist_id uuid not null references public.match_playlists(id) on delete cascade,
  point_id    uuid not null references public.points(id) on delete cascade,
  added_by    uuid default auth.uid() references auth.users(id) on delete set null,
  added_at    timestamptz not null default now(),
  primary key (playlist_id, point_id)
);
create index on public.match_playlist_items (point_id);
create index on public.match_playlist_items (added_by);

alter table public.match_playlists      enable row level security;
alter table public.match_playlist_items enable row level security;
```

- No `position`: the list orders by the point's place in the match.
- A trigger refuses an item whose point is not in the playlist's match.
- **Per-match settings** go in a small side table, not on `matches`, so the
  five-place match access rule and its column grants are untouched:
  `match_player_settings(match_id pk, players_see_statistics boolean,
  players_see_visualizations boolean, held_from_players boolean not null
  default false)`. Null means "follow the team".
- **Team defaults** on `programs`: `players_see_insights boolean not null default true` (Statistics and Visualizations together) and
  `players_match_scope text not null default 'all' check (… in ('all','own'))`.
- **Link:** `match_share_links.include_statistics boolean not null default
  true`. Existing links keep statistics. "Open on this playlist" is a URL
  parameter added to the copied link, the way the film preset is today
  (`withFilmSharePreset`); nothing is stored for it.

### Access rules

| Table | SELECT | INSERT / UPDATE / DELETE |
| --- | --- | --- |
| `match_playlists` | whoever may write it, **or** a workspace member of the match when `visible_to_players` | the match's program staff on a team match; the match's owner on a personal one |
| `match_playlist_items` | follows its playlist | follows its playlist |
| `match_player_settings` | the match's workspace members | program staff |

- Use the workspace helpers (`point_in_my_workspace`, `is_program_staff`),
  **not** `visible_match_ids()`, which admits an opponent who claimed a player
  profile (the 2026-11-04 notes review).
- Decision 6 said hiding is screen-only. The playlist table was the first
  place it was enforced properly, because the table is new, so a hidden
  playlist is not readable by players. Held matches are now in RLS too
  (2026-12-17: 20261217120000, `kept_from_me_ids()`). A team-wide "only their
  own matches" setting was added and removed the same day (20261217160000):
  players open every team match but a held one. Statistics and
  Visualizations are still hidden in the
  app's loaders and components only, not in RLS: points, shots and
  match_stats of a readable match stay readable.

### Database rules to hold to

Checked against the Supabase Postgres guidelines on 2026-12-15. The model
needed no structural change; these are the points the migration must get
right.

- **Policies are set-based, never a function per row.** The `matches` SELECT
  policy was once about 35 times slower for calling a function on every row
  (`20261128120000_scouting_review_fixes.sql`). Write these policies as
  `match_id in (select … )` over the caller's workspaces, and wrap
  `auth.uid()` and any helper as `(select …)` so it is evaluated once.
- **Every foreign key is indexed**, including `created_by` and `added_by`
  (both `on delete set null`): without an index, deleting a user scans the
  table. `playlist_id` is covered by the items' primary key; `match_id` and
  `point_id` have their own.
- **RLS is on for all three new tables**, with grants to `authenticated` and
  `service_role` only. Nothing to `anon`: the public page reads through the
  existing service-role loader.
- **`updated_at` is kept by a trigger** on the playlist, also bumped when its
  items change.
- **New functions are `security definer` with `search_path = ''`** and check
  the caller inside the function. They get no `anon` grant (the project
  default since `20261001184305`).
- **The new columns are safe to add live.** `not null default …` on
  `programs` and `match_share_links` is a metadata-only change.
- **The link column needs its own write path.** `match_share_links` uses
  column-level UPDATE grants and setter functions (`set_match_share_video`);
  `include_statistics` follows the same pattern. The two `programs` columns
  follow `set_program_players_can_share_video`.
- **Per-match settings are written with one upsert** on `match_id`.
- **Adding many points is one statement**, an `insert … select` from the
  point ids with `on conflict do nothing`, returning the count added.
- **Listing a match's playlists is one query** that returns each playlist
  with its point ids, not one query per playlist.

### React and Next.js rules to hold to

Checked against the Vercel React guidelines on 2026-12-15.

- **Playlists load on the server, in parallel with the match.** The rail
  needs them for the first paint, so the match layout fetches them alongside
  `getMatchDetailData()` (`Promise.all`, wrapped in React `cache()`) and
  hands them to `MatchDataProvider`. The browser data file is for writes
  only. No fetch-on-mount in the rail.
- **Choosing a playlist never re-renders the page on the server.** The Video
  tab keeps its filters in the URL with native `history.replaceState`
  (`film-tab.tsx`) so nothing refetches. `?pl=` uses the same mechanism.
  `/pr-check` Stage 3c fails a filter click that renders on the server again.
- **A playlist is passed down as point ids only.** The points are already in
  the match data; the list filters them with a `Set` during render. No
  effect, no copied state.
- **Writes are optimistic** (`useOptimistic`, as the Share popover does) and
  roll back on refusal.
- **Server actions authorise themselves.** The team setting and the hold
  check the caller's role inside the action or its function, not only in the
  UI that shows the control.
- **Do not send what a player will not see.** When Statistics and
  Visualizations are off for a player, the server leaves that data out of
  what it passes to the client. It is less to serialise, and it makes the
  screen-only hiding a little more real at no cost.
- **Nothing here needs a new library or a lazy-loaded bundle.** Removing tags
  takes code out of the Video tab.

### Components

| Piece | Where | Notes |
| --- | --- | --- |
| Migration | `supabase/migrations/<ts>_match_playlists.sql` | Two tables, the side table, the program columns, the link column, policies, the item trigger. |
| Browser data | `src/lib/data/match-playlists.ts` (+ `-logic.ts`) | Same shape as `point-notes.ts`: `Result<T>` for optimistic rollback. List for a match, create, rename, delete, add points, remove point, set visibility, set note. |
| Rail | the match report's rail switcher | Nested rows under Video. Eye per playlist; row menu (Rename, Delete) shown on hover and on the open row. New playlist turns into a name field in place (board 3b). Staff see eyes and menus; players see only playlists turned on. |
| Add one point | `film/film-point-card.tsx` icon row | Add to playlist beside the bookmark. Menu lists this match's playlists and ends in a New playlist row that opens a name field in place (boards 1, 2b). |
| Add many | `film/film-filter-strip.tsx` | "Add N to playlist…" on any applied filter, including Saved only. Each playlist row says how many are new. A new playlist's name is prefilled from the filter's own description. |
| Playlist view | `film/film-tab.tsx` | A playlist is a point set applied to the existing list and player. The strip names it and carries "Playlist note". |
| This point card | `film/film-point-card.tsx` | Fixed header (icons, count), the point, a scrolling notes thread, the composer pinned to the foot. Tags removed. Before a point plays in a playlist it shows the playlist note, with Edit for staff. |
| Empty playlist | `film/film-empty-state.tsx` pattern | "No points yet", how to add, Go to All points (board 3c). |
| Share | `match-detail/share-match-button.tsx` | "Who can open it" gains Coaches and staff only (sets `held_from_players`, turns the link off). "On the link": Statistics becomes a tick box; "Open on this playlist" when one is open. |
| Public page | `src/app/m/[token]/page.tsx`, `match-share-server.ts` | Returns the match's visible playlists, and staff-written notes for the points shown. Honours `include_statistics`. |
| Settings | `settings/teams/team-policies-card.tsx` | "Which matches players can open" and "Players see Statistics and Visualizations" (board 10). |
| Player gating | match report layout, Matches list loader | Applies team defaults, per-match overrides, the hold and the own-matches scope for a viewer whose role is player. |
| Label publish | `lib/services/labels/apply-session.ts` | Back up and re-link playlist items the way bookmarks are. |
| Rederive dialog | the rederive confirm copy | Name playlist points in the warning. |

No new route, so `MAP.md` is unchanged.

### Data flow

1. **Build.** Add to playlist on a point, or Add N on a filter → pick a
   playlist or name a new one → items inserted, optimistic, rolled back on
   refusal. Or New playlist in the rail → an empty, hidden playlist.
2. **Say what it is for.** Add a note in the card → saved on the playlist.
   Notes on individual points are ordinary point notes.
3. **Show it.** Turn the playlist's eye on → players in the team see it under
   Video. For someone outside, Share → Anyone with the link → tick Open on
   this playlist → copy.
4. **Watch.** The player opens the match, picks the playlist, reads the
   playlist note, plays the points, replies on a point.

### Build order

One feature, planned together, built in this order so the first part can ship
alone if the second runs long (Cj, 2026-12-15):

1. **Playlists.** Tables and policies; add a point and add from a filter; the
   rows under Video with the eye on each playlist; the playlist view and
   strip; the This point card (thread, composer, playlist note); Rename and
   Delete; the empty state; removing tags from the point card.
2. **Links and the team setting.** Statistics as a tick box on a link; "Open
   on this playlist"; staff notes on the public page; "Players see Statistics
   and Visualizations" in Settings, with the tabs absent for players when off.
3. **Per-match control.** The per-match override and its lock for players;
   holding a match from Share, including keeping a held match out of Ask and
   the Statistics page for players; "Which matches players can open".

Steps 1 and 2 are what several coaches asked for. Step 3 has thinner evidence
(UGA held one match back).

### Known limits

- **Screen-only hiding is not a guarantee.** A player who knows how can still
  read a match's statistics. That fits "don't overwhelm them".
- **A held match needs more than a hidden tab.** It must also drop out of the
  Matches list, Ask and the Statistics page for players, or it shows up there.
  Ask and Statistics read through RLS, so this is the one place screen-only
  hiding is likely to leak in a way a coach would notice.
- **A playlist is visible to every player who can open the match**, not to one
  player. (A team rule "only their own matches" that would have narrowed it
  was removed on 2026-12-17.)
- **Staff notes on a link** are new exposure: notes are not shown on share
  links today.
- **The link serves the whole match file** when Video is ticked, as it does
  today.

### Error handling

| Case | Behaviour |
| --- | --- |
| Point already in the playlist | Skipped; the menu shows the count that is new. |
| Playlist deleted while open | The view falls back to All points with a toast. |
| Link opened with a playlist that is gone or hidden | Opens the match's normal link view. |
| Match held while its link is on | Choosing the hold asks first, as turning a link off does today, then turns it off. |
| Points re-derived | Items re-link on label publish; rederive cascades and its dialog says so. |

### Testing

- **Database:** playlist policies (staff, player with it hidden, player with
  it on, another program's member, an opponent with a claimed profile); the
  item trigger; `include_statistics` default on existing links.
- **Components (offline specs):** rail nesting and eyes; add menu states;
  the card's four states (thread, empty, long, playlist note); player gating
  for each team and match setting.
- **`/pr-check` Stage 3b:** the Video tab with a playlist open as staff and as
  a player; Share; Settings › Teams.
- **Existing specs to keep green:** `match-film-entry.spec.ts` (capability
  comes from the DB helpers), `point-notes-rls.spec.ts`,
  `match-day-readers.spec.ts`.

## Open questions

1. **The name.** UGA's coach said "folder" and "highlight reel"; no coach said
   "playlist". Worth hearing which word a coach uses.
2. **One match or a season** for Brandeis's "all the examples of that play".
3. **Whether players should see each other's matches** (asked of UGA on the
   first call, not answered). It decides the default for the match-scope rule.
4. **Held matches in Ask and Statistics** are filtered out for players
   (decided 2026-12-15), built with the hold in step 3.
5. **Filters for players** were settled on 2026-12-15: all of them, always.
   An earlier idea of tying Advanced filters to the team setting was dropped.
6. **Stage 01's brief** still describes named folders sent to one player; it
   was not rewritten.

Observed in passing, outside this feature (not acted on):

- `point_bookmarks` SELECT/DELETE use `visible_match_ids()`, so an opponent
  with a claimed profile can read — and delete — a program's bookmarks on a
  shared match, with teammates' user ids. The notes review fixed this class
  for notes and tags only.
- Label publish re-links bookmarks but not `point_notes` or `point_tag_links`;
  notes and tags on a match are lost when its labels are published.

## Also consulted

- `src/app/m/[token]/page.tsx`, `src/app/api/share/[token]/video`,
  `src/components/dashboard/matches/match-detail/share-match-button.tsx`
  (the ladder, the "On the link" rows, the film preset), five coach-call
  transcripts via the synthesis.
- `src/components/dashboard/matches/match-detail/film/film-point-card.tsx`
  (notes thread, composer, tags), `film-quick-filters.tsx` (the quick menu and
  its optional Advanced row), `film-empty-state.tsx`, `film-tab.tsx`.
- `src/components/dashboard/settings/teams/team-policies-card.tsx`,
  `src/components/dashboard/matches/new-match-wizard/StepIndicator.tsx`
  (considered for progress, not used).
- Live DB: columns, constraints and policies of `point_bookmarks`,
  `point_notes`, `point_tags`, `point_tag_links`, `saved_views`,
  `match_share_links`, `program_players`; definitions of `visible_match_ids`,
  `point_in_my_workspace`, `point_workspace_id`, `can_share_match`,
  `user_program_role`, `is_program_staff`; tag, note and bookmark counts on
  2026-12-14.
- `src/lib/data/point-notes.ts`, `src/lib/data/match-share-server.ts`,
  `src/lib/match-video/point-set.ts`.
- `src/lib/services/labels/apply-session.ts` (bookmark backup / re-link),
  `src/app/api/splitstep/jobs/[jobId]/rederive/handler.ts` (header).
- `docs/ui-revamp-guardrails.md` §3.5, §4;
  `.skills/advantage-analytics-design/SKILL.md` and
  `reference/empty-and-loading.md`.
