# Plan — playlists (workspace: saved-point folders)

Input: `02_design/output/design.md` (third version, 2026-12-15) and
`01_brief/output/brief.md`. The visual source is the design canvas, page
"Match rail and permissions", row "Final screens"; board numbers below are
that row's.

27 steps in three phases, matching the design's Build order. Each phase ends
in a state that can ship without the next. Each step is sized for one fresh
subagent: one surface, and at most one large file.

## Scope against the brief

The contract says the plan must not exceed the brief. The brief was written
on 2026-11-17 and was not rewritten when the design changed (design, Open
question 6). This plan follows the design. Where the two disagree, the design
records a later decision by Cj:

| Brief | Design, and this plan |
| --- | --- |
| A folder spans matches and has a subject player | One match per playlist, no subject player (Decision 1) |
| Coach sets the order | Match order, no reordering (Decision 12) |
| Draft until sent; only the subject player watches | An eye per playlist; every player who can open the match sees it (Decision 4, Known limits) |
| Non-goal: changing how tags behave | Tags come off the point card (Decision 13). The tables stay. |
| Not in the brief | What a link shows, the team setting, the per-match override and the hold (Decisions 5, 10). These are phases 2 and 3. |
| Building and watching work on a phone | Not designed. No step here adds phone layouts; the Video tab's existing phone behaviour must not regress. |

If any row should hold to the brief instead, edit this plan before stage 04.

## Conventions for every step

- **Verification baseline:** `npm run typecheck`, `npm run lint`,
  `npm run format:check`, plus the spec the step names. Not repeated below.
- **UI steps** read `.skills/advantage-analytics-design/SKILL.md` and
  `docs/ui-revamp-guardrails.md` first, run `trace-route` before editing, and
  pass the `widget-states` gate. The layouts were approved on the canvas; a
  step that needs a layout the boards do not show stops and asks.
- **Migrations** are written to `supabase/migrations/` and are not
  hand-formatted. The live database is production and the only database.
  **Applying a migration needs Cj's go-ahead each time**; a step that writes
  one stops at "written and tested locally" until then.
- **Live-DB specs** run serially under the existing lock and are never run
  with `LIVE_DB_ALLOW_PROD` in a gate or loop.
- No new route, so `MAP.md` does not change.

---

## Phase 1 — Playlists

### 1. Migration: playlist tables

- **Files:** `supabase/migrations/<ts>_match_playlists.sql` (new);
  `tests/database/match-playlists.test.mjs` (new).
- **Change:** `match_playlists` and `match_playlist_items` exactly as in the
  design's Data model. The trigger that refuses an item whose point is not in
  the playlist's match. `updated_at` trigger on the playlist, also bumped when
  its items change. RLS on, policies per the Access rules table, written
  set-based (`match_id in (select …)`, `(select auth.uid())`), using the
  workspace helpers and not `visible_match_ids()`. A hidden playlist is not
  readable by players. Grants to `authenticated` and `service_role` only. One
  function to add many points in one statement, returning the count added
  (`security definer`, `search_path = ''`, caller checked inside).
- **Verify:** the database test covers the trigger, the count returned when
  some points are already in, cascade on match and point delete, and
  `updated_at` moving when items change.

### 2. RLS spec for playlists

- **Files:** `tests/match-playlists-rls.spec.ts` (new), modelled on
  `tests/point-notes-rls.spec.ts`.
- **Change:** none to product code.
- **Verify:** five readers against a team match: staff (reads and writes), a
  player with the playlist hidden (sees nothing), a player with it on (reads,
  cannot write), a member of another program (nothing), an opponent with a
  claimed profile (nothing). One personal match: the owner reads and writes.
  Signed out: nothing.
- **Needs:** step 1 applied.

### 3. Data layer

- **Files:** `src/lib/data/match-playlists-logic.ts`,
  `src/lib/data/match-playlists.ts`, `src/lib/data/match-playlists-server.ts`
  (all new); `tests/match-playlists-logic.spec.ts` (new).
- **Change:** types; name and note validation matching the table's checks;
  "how many of these points are new to this playlist"; the prefilled name
  from a filter description. Browser file, writes only, in the shape of
  `point-notes.ts` (`Result<T>`): create, rename, delete, add points, remove
  point, set visibility, set note. Server file: one query returning a match's
  playlists each with its point ids, wrapped in React `cache()`.
- **Verify:** the logic spec, offline.

### 4. Load playlists with the match

- **Files:** `src/app/dashboard/matches/(detail)/[matchId]/layout.tsx`; the
  `MatchDataProvider` file; a new small client context for playlists
  (optimistic state and the write callbacks).
- **Change:** the layout fetches playlists in parallel with
  `getMatchDetailData()` (`Promise.all`) and hands them to the provider. The
  client context holds them with `useOptimistic` and rolls back on refusal.
  No fetch on mount anywhere.
- **Verify:** an offline spec that the context adds, renames, removes and
  rolls back. The match page still loads with no playlists.
- **Needs:** step 3.

### 5. `?pl=` in the URL

- **Files:** `src/components/dashboard/matches/match-detail/report-view.ts`,
  `match-report-context.tsx`; `tests/report-view.spec.ts`.
- **Change:** the open playlist is a URL parameter read on load and written
  with native `history.replaceState`, the way the Video tab's filters are.
  Choosing a playlist switches to the Video view. An id that is not in the
  loaded list is dropped.
- **Verify:** `report-view.spec.ts` gains cases for reading, writing and an
  unknown id. Choosing a playlist makes no server request.

### 6. Rail rows under Video

- **Files:** `report-view-switcher.tsx`; a new
  `match-detail/report-playlist-rows.tsx`;
  `src/components/dashboard/loading/match-report-pending.tsx` only if the
  skeleton must change.
- **Change:** boards 3, 3b. Under Video: All points, one row per playlist,
  New playlist. Staff see an eye on each playlist and a row menu (Rename,
  Delete) on hover and on the open row. New playlist becomes a name field in
  place and creates an empty, hidden playlist. Delete asks first. Players see
  only playlists that are on, with no eye and no menu.
- **Verify:** a new offline spec, `tests/report-playlist-rows.spec.ts`:
  nesting, the eye toggling, rename in place, delete, the player view,
  keyboard reach. Stage 3b eyes-on later.
- **Needs:** steps 4, 5.

### 7. Playlist view in the Video tab

- **Files:** `film/film-tab.tsx`, `film/film-filter-strip.tsx`,
  `film/film-empty-state.tsx`; `tests/film-point-set.spec.ts`.
- **Change:** an open playlist is a point set applied to the existing list
  and player (`lib/match-video/point-set.ts`), filtered with a `Set` during
  render. The strip reads "Playlist · name · 9 of 87 points · Playlist note".
  Empty playlist: "No points yet", how to add, Go to All points (board 3c). A
  playlist deleted while open falls back to All points with a toast. Filters
  still work inside a playlist. Points play in match order.
- **Verify:** `film-point-set.spec.ts` gains playlist cases; the existing
  film specs stay green.
- **Needs:** step 5.

### 8. Remove tags from the point card

- **Files:** `film/film-point-card.tsx`, `film/use-point-notes.ts`,
  `film/film-tab.tsx`; `src/lib/data/point-notes.ts` and
  `point-notes-logic.ts` only for code that is left unused.
- **Change:** the tag row and its editor come off the card (Decision 13).
  Notes and bookmarks are untouched. The tag tables and their policies stay;
  `tests/point-notes-rls.spec.ts` keeps its tag cases.
- **Verify:** `point-notes-logic.spec.ts`, `film-read-only-states.spec.ts`,
  `ask-tags.spec.ts` green. No import of removed code remains.

### 9. Add a point to a playlist

- **Files:** a new `film/add-to-playlist-menu.tsx`;
  `film/film-point-card.tsx` (icon row only).
- **Change:** boards 1, 2b. An Add to playlist icon beside the bookmark. The
  menu lists this match's playlists, ticks the ones the point is in, and ends
  in a New playlist row that opens a name field in place. Staff only; absent
  in read-only views.
- **Verify:** a new offline spec, `tests/add-to-playlist-menu.spec.ts`:
  listed, already in, new playlist, refusal rolls back.
- **Needs:** steps 4, 8 (same file as 8, so after it).

### 10. Add many from a filter

- **Files:** `film/film-filter-strip.tsx`; `film/add-to-playlist-menu.tsx`.
- **Change:** board 2. "Add N to playlist…" on any applied filter, Saved
  only included. Each playlist row says how many are new. A new playlist's
  name is prefilled from the filter's description. One write for the batch.
- **Verify:** the menu spec gains the batch cases (some new, none new,
  prefilled name).
- **Needs:** steps 7, 9.

### 11. The This point card

- **Files:** `film/film-point-card.tsx`.
- **Change:** boards 3d, 3e and the card row. Fixed header (icons, count),
  the point, a scrolling notes thread, the composer pinned to the foot. In a
  playlist, before a point plays, the card shows the playlist note, with Edit
  for staff; "Playlist note" in the strip brings it back. Players can reply
  on a point as they can today.
- **Verify:** a new offline spec for the card's four states (thread, empty,
  long thread, playlist note) and the note's edit and save.
- **Needs:** steps 7, 9 (same file as 8 and 9, so last of the three).

### 12. Keep playlists through a label publish and a rederive

- **Files:** `src/lib/services/labels/apply-session.ts`;
  `tests/label-apply-session.spec.ts`; the rederive confirmation's copy
  (find it from `src/app/api/splitstep/jobs/[jobId]/rederive/handler.ts`
  outward; name the file under "Also consulted" in the build log).
- **Change:** back up and re-link playlist items the way bookmarks are. The
  rederive warning names playlist points.
- **Verify:** the apply-session spec gains a playlist item that survives a
  publish; `rederive-handler.spec.ts` green.
- **Needs:** step 1.

### 13. Phase 1 gate

- **Files:** none.
- **Verify:** `npm run test`, `npm run build`. Eyes-on as the verifier
  account: the Video tab with a playlist open as staff and as a player, the
  rail, both add menus, the empty playlist, the card. Phase 1 is shippable
  here.

---

## Phase 2 — Links and the team setting

### 14. Migration: link and team columns

- **Files:** `supabase/migrations/<ts>_playlist_link_and_team_setting.sql`;
  `tests/database/` test beside it.
- **Change:** `match_share_links.include_statistics boolean not null default
  true` with its column grant and a setter in the pattern of
  `set_match_share_video`. `programs.players_see_insights boolean not null
  default true` with a setter in the pattern of
  `set_program_players_can_share_video`. Both setters check the caller.
- **Verify:** existing links read `true`; a non-staff caller is refused by
  each setter; `match-share-links-rls.spec.ts` green.

### 15. Share popover: what a link shows

- **Files:** `match-detail/share-match-button.tsx`;
  `(detail)/[matchId]/share-actions.ts`; `src/lib/data/match-share-format.ts`;
  `tests/share-popover.spec.ts`, `tests/match-share-format.spec.ts`.
- **Change:** board 6. Under "On the link", Statistics becomes a tick box.
  "Open on this playlist" appears when a visible playlist is open and adds
  `?pl=` to the copied link, the way the film preset does. Nothing is stored
  for it.
- **Verify:** both specs gain cases; `match-share-enable-action.spec.ts`
  green.
- **Needs:** steps 5, 14.

### 16. Public link loader

- **Files:** `src/lib/data/match-share-server.ts`;
  `tests/match-share-video.spec.ts` or a new spec beside it.
- **Change:** the loader returns the match's visible playlists with their
  point ids and notes, and the staff-written notes for the match's points. It
  leaves statistics out when `include_statistics` is off. Players' replies
  are never returned.
- **Verify:** a spec on the loader's output for the three cases; hidden
  playlists and player notes absent.
- **Needs:** steps 1, 14.

### 17. Public page

- **Files:** `src/app/m/[token]/page.tsx`; the read-only branches of the
  film components it renders.
- **Change:** board 9. `?pl=` opens the playlist; a gone or hidden one opens
  the normal link view. The card shows the coach's notes and has no reply
  box. The Statistics view is absent when the link leaves it out.
- **Verify:** `match-share-browser.spec.ts` and
  `film-read-only-states.spec.ts` gain cases.
- **Needs:** steps 7, 11, 16.

### 18. Settings: players see Statistics and Visualizations

- **Files:** `settings/teams/team-policies-card.tsx`;
  `settings/team-actions.ts`; `src/lib/data/team-settings-server.ts`.
- **Change:** board 10, the second row. One switch in Policies. The server
  action checks the caller's role itself.
- **Verify:** an offline spec on the card's row; the action refuses a
  player.
- **Needs:** step 14.

### 19. Apply the team setting for players

- **Files:** `src/lib/data/match-detail-server.ts`;
  `(detail)/[matchId]/page.tsx`; `report-view.ts`.
- **Change:** for a viewer whose role is player, when the team setting is
  off: the Statistics and Visualizations rows do not appear, the page opens
  on Video, and the server leaves that data out of what it passes to the
  client. Staff and personal workspaces are unchanged. Video, every point and
  every filter stay (Decision 3).
- **Verify:** `report-view.spec.ts` cases for the reduced set; a loader spec
  that the stats payload is absent for a player and present for staff.
- **Needs:** step 14.

### 20. Phase 2 gate

- **Verify:** `npm run test`, `npm run build`. Eyes-on: Share, a link opened
  on a playlist with and without Statistics, Settings › Teams, a player's
  match page with the setting off.

---

## Phase 3 — Per-match control

### 21. Migration: per-match settings and match scope

- **Files:** `supabase/migrations/<ts>_match_player_settings.sql`; a
  `tests/database/` test.
- **Change:** `match_player_settings` as in the design (null means "follow
  the team"), RLS per the Access rules table, written with one upsert through
  a staff-checked function. `programs.players_match_scope` with its check and
  setter.
- **Verify:** staff upsert; a player reads but cannot write; another
  program reads nothing.

### 22. Held matches out of Ask for players

- **Files:** a migration changing `ask.my_matches()` and
  `ask.my_match_ids()`; `tests/database/scouting.test.mjs` and the Ask
  database tests.
- **Change:** a match held from players is left out of those two functions
  when the viewer is a player in its program. The scouting branch they share
  with `can_read_match()`, the `matches` SELECT policy and
  `visible_match_ids()` is not touched.
- **Verify:** `scouting.test.mjs` still finds the five places in agreement;
  a new case shows a held match absent for a player and present for staff.
- **Needs:** step 21. **Highest-risk step in the plan**: it edits functions
  every Ask question runs through. Review with `rls-boundary-reviewer`.

### 23. Per-match override in the rail

- **Files:** `report-view-switcher.tsx`; a new server action file beside
  `share-actions.ts`; `match-detail-server.ts` for the read.
- **Change:** boards 4, 7, 7b. Staff get a quiet control on the Statistics
  and Visualizations rows to hide or show them on this match. A player sees a
  lock on a row hidden on this match only, and no row when the team hides it.
- **Verify:** offline spec for the four combinations of team and match
  setting, as staff and as player.
- **Needs:** steps 19, 21.

### 24. Hold a match from Share

- **Files:** `share-match-button.tsx`; `share-actions.ts`;
  `tests/share-popover.spec.ts`.
- **Change:** board 5. "Who can open it" gains Coaches and staff only. With
  a link on, choosing it asks first, then turns the link off and sets the
  hold.
- **Verify:** the popover spec gains the hold and its confirmation.
- **Needs:** steps 15, 21.

### 25. Apply the hold and the match scope for players

- **Files:** the match layout (a held match is not found for a player); the
  Matches list loader; the loaders behind any page that totals a player's
  matches.
- **Change:** a held match, and under "own matches only" a teammate's match,
  is absent for a player from the Matches list, the match page and
  player-facing totals.
- **Verify:** loader specs for a player and for staff.
- **Needs:** step 21. **Not yet sized:** the list of loaders is not known.
  The step starts by listing them; if there are more than three, stage 04
  splits it into one task per loader.

### 26. Settings: which matches players can open

- **Files:** `team-policies-card.tsx`; `team-actions.ts`;
  `team-settings-server.ts`.
- **Change:** board 10, the first row: all team matches, or only their own.
- **Verify:** the card's offline spec gains the row; the action refuses a
  player.
- **Needs:** step 21.

### 27. Final gate

- **Verify:** `/pr-check full`, run by Cj.

---

## Order dependencies

- Phases run in order. Within a phase, steps run in number order unless
  noted; the numbering already respects every "Needs".
- `film-point-card.tsx` is edited by steps 8, 9 and 11, in that order, never
  in parallel. `report-view-switcher.tsx` by 6 then 23.
  `share-match-button.tsx` by 15 then 24. `team-policies-card.tsx` by 18
  then 26.
- Steps 2, 13, 20 and every eyes-on check need that phase's migration
  applied to the live database, which waits on Cj. Until then UI steps are
  verified with offline specs only.
- Steps 3 to 11 can be built before step 1 is applied, but not merged.
- Step 12 can run any time after step 1.

## Test strategy

- **Database first.** Each migration ships with a `tests/database/` test for
  its triggers, functions and defaults. Access is proved by one live RLS spec
  (step 2) with the five readers the design names, including the opponent
  with a claimed profile.
- **Logic offline.** Validation, counts and URL state are pure functions
  with their own specs (steps 3, 5).
- **Components offline.** Each new piece of UI gets an offline component
  spec for its states: rail rows, add menu, the card's four states, the
  policies rows, the override's four combinations.
- **Player gating is tested at the loader**, not only on screen: what the
  server passes to a player is asserted (steps 19, 25), since hiding is
  screen-only by decision and the loader is the one place it is real.
- **Eyes-on per phase** as the verifier account, as staff and as a player,
  at 1280. Stage 3c must show that choosing a playlist renders nothing on
  the server and adds no database request.
- **Specs that must stay green throughout:** `match-film-entry.spec.ts`,
  `point-notes-rls.spec.ts`, `match-day-readers.spec.ts`,
  `film-read-only-states.spec.ts`, `match-share-links-rls.spec.ts`,
  `tests/database/scouting.test.mjs`.
- **Not covered:** phone layouts (not designed); query timing on the new
  policies (measure with `explain` once step 1 is applied).

## Open points for Cj

1. **The brief.** The table at the top lists where this plan leaves it.
2. **Applying migrations.** Three, one per phase, each on your go-ahead.
3. **Step 25's size** is unknown until the loaders are listed.
4. **The name** (folder, highlight reel or playlist) is still open in the
   design. Every user-visible string in this plan says "playlist".

## Also consulted

To confirm file names and sizes only:
`src/components/dashboard/matches/match-detail/` (listing; line counts of
the film files, `report-view-switcher.tsx`, `share-match-button.tsx`),
`src/app/dashboard/matches/(detail)/[matchId]/` (listing),
`src/lib/data/` (`point-notes.ts`, `match-share-server.ts`,
`match-detail-server.ts`, `team-settings-server.ts`),
`src/components/dashboard/settings/team-actions.ts`,
`src/lib/services/labels/apply-session.ts` (bookmark lines),
`tests/` and `tests/database/` (listings), `supabase/migrations/` (latest
names, and which files define `ask.my_matches`).
