# Tasks — claude/saved-point-folders-01d1bf

> Scope: match playlists (work/saved-point-folders): playlists under Video, links and the team setting, per-match control.

Run one with `/task-next`. To drain the file, loop a plain-text instruction —
**not** `/loop /task-next`, which a scheduled fire cannot invoke:

> `/loop Read .claude/skills/task-next/SKILL.md and follow it exactly — run one task from this branch's queue; do not add, edit, or reorder tasks; then stop.`

Append freely while it runs: the queue is re-read at the start of every
iteration, and the runner only ever rewrites a task's `status:` line.
Mark a task `next` to jump the queue.

Status values: `todo` (eligible to run), `next` (jump the queue), `doing` /
`done` / `blocked` (written by the runner around a dispatch), and `later`
(deferred — `/task-next`'s picker never selects it, so a loop drain skips
straight past it; promote a task to `todo` by hand once it's actually
ready).

## T1 · Write the playlist tables migration

- **status:** done
- **model:** fable
- **files:** best guess — `supabase/migrations/<ts>_match_playlists.sql` (new), `tests/database/match-playlists.test.mjs` (new)
- **done when:**
  - [ ] A new migration creates `match_playlists` and `match_playlist_items` with the columns, checks, foreign keys and indexes in design.md "Data model", with RLS enabled on both and grants to `authenticated` and `service_role` only
  - [ ] The policies follow design.md "Access rules", are written set-based (`match_id in (select …)`, `(select auth.uid())`), use the workspace helpers and never call `visible_match_ids()`; a playlist with `visible_to_players` false is not selectable by a player
  - [ ] A trigger refuses an item whose point is not in the playlist's match, and the playlist's `updated_at` moves on its own update and when its items change
  - [ ] One `security definer` function with `search_path = ''` adds many points in one statement, checks the caller inside, and returns the count actually added
  - [ ] `tests/database/match-playlists.test.mjs` covers the trigger refusal, the returned count when some points are already in, cascade on match delete and on point delete, and `updated_at` moving when items change
- **notes:** Plan step 1; design.md "Data model", "Access rules", "Database rules to hold to". Write the file only, never apply it: the live database is production. Applying needs Cj's go-ahead (plan, Conventions). Do not hand-format the migration.

## T2 · Write the playlists RLS spec

- **status:** done
- **model:** fable
- **needs:** T1
- **files:** best guess — `tests/match-playlists-rls.spec.ts` (new), modelled on `tests/point-notes-rls.spec.ts`
- **done when:**
  - [ ] `tests/match-playlists-rls.spec.ts` exists and uses the live-DB fixture and lock (`tests/fixtures/live-db.ts`), so it skips against the production project
  - [ ] Against a team match it has a case for each of five readers: staff reads and writes; a player with the playlist hidden sees nothing; a player with it on reads and cannot write; a member of another program sees nothing; an opponent with a claimed profile sees nothing
  - [ ] It has a personal-match case where the owner reads and writes, and a signed-out case that reads nothing
  - [ ] The diff changes no product code and sets `LIVE_DB_ALLOW_PROD` nowhere
- **notes:** Plan step 2. The spec cannot pass until T1's migration is applied, which waits on Cj; the criteria are about what the file contains, not a live pass. Applying needs Cj's go-ahead (plan, Conventions). Never run it with `LIVE_DB_ALLOW_PROD=1`.

## T3 · Add the playlists data layer

- **status:** done
- **model:** opus
- **needs:** T1
- **files:** best guess — `src/lib/data/match-playlists-logic.ts`, `src/lib/data/match-playlists.ts`, `src/lib/data/match-playlists-server.ts`, `tests/match-playlists-logic.spec.ts` (all new)
- **done when:**
  - [ ] `match-playlists-logic.ts` exports the playlist types, name and note validation matching the table's checks (name 1–60 trimmed, note up to 600), a "how many of these points are new to this playlist" function, and the prefilled name from a filter description
  - [ ] `match-playlists.ts` is a browser file returning `Result<T>` in the shape of `point-notes.ts`, with create, rename, delete, add points (one call to T1's batch function), remove point, set visibility and set note, and no reads
  - [ ] `match-playlists-server.ts` exports one loader, wrapped in React `cache()`, that returns a match's playlists each with its point ids in one query
  - [ ] `tests/match-playlists-logic.spec.ts` covers validation bounds, the new-points count (some new, none new) and the prefilled name, with no network or database access
- **notes:** Plan step 3. Column and function names come from T1's migration file, not from a live database. Applying the migration needs Cj's go-ahead (plan, Conventions); nothing here depends on it.

## T4 · Load playlists with the match

- **status:** done
- **model:** opus
- **needs:** T3
- **files:** best guess — `src/app/dashboard/matches/(detail)/[matchId]/layout.tsx`, `src/components/dashboard/matches/match-data-provider.tsx`, a new client context beside it (e.g. `match-playlists-context.tsx`), a new offline spec
- **done when:**
  - [ ] The match layout fetches playlists in the same `Promise.all` as `getMatchDetailData()` and passes them to the provider
  - [ ] A new client context holds the playlists with `useOptimistic`, exposes the write callbacks from `match-playlists.ts`, and restores the previous state when a write is refused
  - [ ] No component added or changed here fetches playlists in an effect on mount
  - [ ] A new offline spec asserts the context adds, renames, removes and rolls back on refusal, and that it renders with an empty playlist list
- **notes:** Plan step 4. `layout.tsx` is edited again by T26.

## T5 · Carry the open playlist in `?pl=`

- **status:** done
- **model:** opus
- **files:** best guess — `src/components/dashboard/matches/match-detail/report-view.ts`, `src/components/dashboard/matches/match-detail/match-report-context.tsx`, `tests/report-view.spec.ts`
- **done when:**
  - [ ] The open playlist is read from a `pl` URL parameter on load and written with native `history.replaceState`, the way the Video tab's filters are, with no `router.push`, `router.replace` or server action on choosing one
  - [ ] Choosing a playlist switches the report to the Video view
  - [ ] A `pl` id that is not in the loaded playlists is dropped from state and from the URL
  - [ ] `tests/report-view.spec.ts` gains cases for reading `pl`, writing it, and an unknown id
- **notes:** Plan step 5. /pr-check Stage 3c later checks that choosing a playlist renders nothing on the server and adds no database request (plan, Test strategy). `report-view.ts` is edited again by T21.

## T6 · Add playlist rows under Video in the rail

- **status:** done
- **model:** opus
- **needs:** T4, T5
- **files:** best guess — `src/components/dashboard/matches/match-detail/report-view-switcher.tsx`, `src/components/dashboard/matches/match-detail/report-playlist-rows.tsx` (new), `tests/report-playlist-rows.spec.ts` (new); `src/components/dashboard/loading/match-report-pending.tsx` only if the skeleton must change
- **routes:** /dashboard/matches/[matchId]
- **done when:**
  - [ ] Under Video the rail lists All points, one row per playlist, and New playlist, nested under the Video row
  - [ ] Staff get an eye on each playlist row that toggles `visible_to_players`, and a row menu with Rename (in place) and Delete (asks first), shown on hover and on the open row
  - [ ] New playlist turns into a name field in place and creates an empty, hidden playlist
  - [ ] A player sees only playlists that are on, with no eye, no menu and no New playlist row
  - [ ] `tests/report-playlist-rows.spec.ts` covers nesting, the eye toggling, rename in place, delete, the player view and keyboard reach
- **notes:** Plan step 6; canvas boards 3, 3b ("Match rail and permissions", row "Final screens"). Read `.skills/advantage-analytics-design/SKILL.md` and `docs/ui-revamp-guardrails.md` first, run `trace-route` before editing, pass the `widget-states` gate. A layout the boards do not show: stop and ask. `report-view-switcher.tsx` is edited again by T24.

## T7 · Show an open playlist in the Video tab

- **status:** done
- **model:** opus
- **needs:** T4, T5
- **files:** best guess — `src/components/dashboard/matches/match-detail/film/film-tab.tsx`, `film/film-filter-strip.tsx`, `film/film-empty-state.tsx`, `src/lib/match-video/point-set.ts`, `tests/film-point-set.spec.ts`
- **routes:** /dashboard/matches/[matchId]
- **done when:**
  - [ ] An open playlist is applied as a point set (`lib/match-video/point-set.ts`) to the existing list and player, filtered with a `Set` during render, in match order, with the existing filters still applying inside it
  - [ ] The filter strip reads "Playlist · name · N of M points · Playlist note" while a playlist is open
  - [ ] An empty playlist shows "No points yet", how to add, and a Go to All points action
  - [ ] A playlist deleted while open falls back to All points and raises a toast
  - [ ] `tests/film-point-set.spec.ts` gains playlist cases, including the fullscreen drawer's header naming the playlist and listing only its points
- **notes:** Plan step 7; board 3c for the empty state. The fullscreen drawer is the same list on the same filters, so no separate fullscreen work here; the opening and notes on the video are T12 and T13. Same UI conventions as T6. `film-tab.tsx` is edited next by T8, `film-filter-strip.tsx` by T10.

## T8 · Remove tags from the point card

- **status:** done
- **model:** opus
- **needs:** T7
- **files:** best guess — `src/components/dashboard/matches/match-detail/film/film-point-card.tsx`, `film/use-point-notes.ts`, `film/film-tab.tsx`; `src/lib/data/point-notes.ts` and `point-notes-logic.ts` only for code left unused
- **routes:** /dashboard/matches/[matchId]
- **done when:**
  - [ ] The tag row and its editor are gone from `film-point-card.tsx`, and notes and bookmarks render as before
  - [ ] No import of the removed tag code remains anywhere in `src/`
  - [ ] No migration is added or changed, and the tag cases in `tests/point-notes-rls.spec.ts` are untouched
  - [ ] `tests/point-notes-logic.spec.ts`, `tests/film-read-only-states.spec.ts` and `tests/ask-tags.spec.ts` lose no assertion other than ones about the removed card UI
- **notes:** Plan step 8; design Decision 13. The tag tables and their policies stay. First of three edits to `film-point-card.tsx` (T8, T9, T11, in that order, never in parallel).

## T9 · Add a point to a playlist from the card

- **status:** done
- **model:** opus
- **needs:** T4, T8
- **files:** best guess — `src/components/dashboard/matches/match-detail/film/add-to-playlist-menu.tsx` (new), `film/film-point-card.tsx` (icon row only), `tests/add-to-playlist-menu.spec.ts` (new)
- **routes:** /dashboard/matches/[matchId]
- **done when:**
  - [ ] An Add to playlist icon sits beside the bookmark in the card's icon row for staff, and is absent for players and in read-only views
  - [ ] The menu lists this match's playlists, ticks the ones the point is already in, and ends in a New playlist row that opens a name field in place
  - [ ] Ticking and unticking write through the playlists context, and a refused write restores the previous tick
  - [ ] `tests/add-to-playlist-menu.spec.ts` covers listed, already in, new playlist, and refusal rolling back
- **notes:** Plan step 9; boards 1, 2b. Add to playlist lives on the card and the filter strip only: not on a row's hover actions, the video controls or fullscreen (plan, Known gaps). Save stays as it is. Same UI conventions as T6. Second edit to `film-point-card.tsx`.

## T10 · Add many points from a filter

- **status:** done
- **model:** opus
- **needs:** T7, T9
- **files:** best guess — `src/components/dashboard/matches/match-detail/film/film-filter-strip.tsx`, `film/add-to-playlist-menu.tsx`, `tests/add-to-playlist-menu.spec.ts`
- **routes:** /dashboard/matches/[matchId]
- **done when:**
  - [ ] "Add N to playlist…" appears on the filter strip whenever a filter is applied, Saved only included, for staff only
  - [ ] Each playlist row in that menu says how many of the N points are new to it
  - [ ] A new playlist's name is prefilled from the filter's description
  - [ ] The batch is one write (the batch function from T1 through `match-playlists.ts`), not one per point
  - [ ] `tests/add-to-playlist-menu.spec.ts` gains batch cases for some new, none new and the prefilled name
- **notes:** Plan step 10; board 2. Same UI conventions as T6.

## T11 · Rebuild the This point card

- **status:** done
- **model:** opus
- **needs:** T7, T9
- **files:** best guess — `src/components/dashboard/matches/match-detail/film/film-point-card.tsx`, a new offline spec (e.g. `tests/film-point-card.spec.ts`)
- **routes:** /dashboard/matches/[matchId]
- **done when:**
  - [ ] The card has a fixed header (icons, count), the point, a scrolling notes thread, and the composer pinned to the foot
  - [ ] In a playlist, before a point plays, the card shows the playlist note, with Edit for staff that saves through the playlists context; "Playlist note" in the strip brings it back
  - [ ] A player can still reply on a point and gets no Edit on the playlist note
  - [ ] A new offline spec covers the card's four states (thread, empty, long thread, playlist note) and the note's edit and save
- **notes:** Plan step 11; boards 3d, 3e and the card row. Third and last edit to `film-point-card.tsx`. Replies are written here, not in fullscreen (plan, Known gaps). Same UI conventions as T6.

## T12 · Fullscreen: playlist opening and point note

- **status:** blocked
- **model:** opus
- **needs:** T7, T11
- **files:** best guess — `src/components/dashboard/matches/match-detail/film/film-room-note.tsx` (new), `film/film-fullscreen.tsx`, `.skills/advantage-analytics-design/reference/chrome.md`, `tests/film-room-note.spec.ts` (new)
- **routes:** /dashboard/matches/[matchId]
- **done when:**
  - [ ] Opening a playlist that has a note in fullscreen shows, in the left third over a dark fade: the eyebrow "Playlist · N points", the name in `.text-display`, the note, the byline, "Play the first point" built with `advButton()`, and "or pick a point from the list"; it goes when a point starts, and a playlist with no note opens as today
  - [ ] While a point with notes plays, its latest staff note shows as the note text and one line of the author's `PersonAvatar`, their name, and "· N reply" only when there are replies, with no label, date or link; it shows on All points as well as in a playlist
  - [ ] `StickyNote` is added to the glyph registry in `.skills/advantage-analytics-design/reference/chrome.md` as "this point has notes"
  - [ ] `tests/film-room-note.spec.ts` covers the opening showing only for a playlist with a note and going when a point starts, and the latest staff note with avatar, name and conditional reply count
- **notes:** Plan step 12, first half (split: placement and the switch are T13); canvas boards O1a (row P) and D4 (row R), chosen by Cj 2026-12-15. Type sizes and tokens are in the plan step. Notes are read-only in fullscreen (plan, Known gaps). The two calls in "Open points for Cj" 5 stand unless Cj says otherwise. `film-fullscreen.tsx` is about 2,000 lines: read only what this needs. Same UI conventions as T6.

## T13 · Fullscreen: note placement and Show notes switch

- **status:** todo
- **model:** opus
- **needs:** T12
- **files:** best guess — `src/components/dashboard/matches/match-detail/film/film-fullscreen.tsx`, `film/film-room-note.tsx`, `film/film-transport.tsx`, `film/film-room-prefs.ts`, `film/use-corner-drag.ts` (reuse), `tests/film-room-note.spec.ts`
- **routes:** /dashboard/matches/[matchId]
- **done when:**
  - [ ] The note sits in the room's stack under the court card, lined up with the scoreboard's left edge, and moves up under the scoreboard when the court card is closed
  - [ ] The note can be dragged and nudged with the arrow keys and remembers its corner through `use-corner-drag.ts` with its own storage key, and its fade moves with it
  - [ ] A "Show notes" on/off switch sits beside "Show the court" in the transport and is remembered the way the court's is
  - [ ] `tests/film-room-note.spec.ts` gains cases for the switch hiding the note and being remembered, stacking under the court and moving up when the court is off, and moving by keyboard
  - [ ] The diff removes or skips no assertion in `tests/film-filters-fullscreen.spec.ts`, `tests/film-focus-trap.spec.ts` or `tests/film-board-position.spec.ts`
- **notes:** Plan step 12, second half; canvas boards T2b and T2c (row Q). Same UI conventions as T6.

## T14 · Show a note glyph on list rows

- **status:** later
- **model:** opus
- **needs:** T8, T12
- **files:** best guess — `src/components/dashboard/matches/match-detail/film/point-list.tsx` (row only), `film/point-list-tone.ts`, a new offline spec
- **routes:** /dashboard/matches/[matchId]
- **done when:**
  - [ ] A row whose point has notes renders the `StickyNote` glyph at 12px just before the score, labelled "Has notes"; a row without notes renders none
  - [ ] The glyph uses `--on-dark-muted` in the fullscreen room and the matching ink on the Video tab
  - [ ] A new offline spec asserts a row with and without notes in both tones
  - [ ] The diff to `point-list.tsx` touches only the row
- **notes:** Plan step 13. LAYOUT HOLD, so `later` (stage 04 deviation from "status: todo"): no canvas board shows this glyph on the Video tab list. The plan says show Cj that list before and after and commit only on a yes, and AGENTS.md ("A layout change is the user's call") says unattended runs never change layout. Promote to `todo` by hand once Cj approves. `point-list.tsx` is about 1,600 lines.

## T15 · Keep playlists through publish and rederive

- **status:** done
- **model:** opus
- **needs:** T1
- **files:** best guess — `src/lib/services/labels/apply-session.ts`, `tests/label-apply-session.spec.ts`; the rederive confirmation's copy, found from `src/app/api/splitstep/jobs/[jobId]/rederive/handler.ts` outward
- **done when:**
  - [ ] `apply-session.ts` backs up and re-links playlist items the way it does bookmarks
  - [ ] `tests/label-apply-session.spec.ts` gains a playlist item that survives a publish
  - [ ] The rederive confirmation's copy names playlist points among what is affected
  - [ ] The diff removes or skips no assertion in `tests/rederive-handler.spec.ts`
- **notes:** Plan step 14. Name the rederive confirmation file under "Also consulted" in the build log. No user-visible refusal is added (AGENTS.md, no `derivation_failed` blockers).

## T16 · Write the link and team columns migration

- **status:** todo
- **model:** fable
- **files:** best guess — `supabase/migrations/<ts>_playlist_link_and_team_setting.sql` (new), a new `tests/database/*.test.mjs` beside the others
- **done when:**
  - [ ] The migration adds `match_share_links.include_statistics boolean not null default true` with its column grant, and a setter in the pattern of `set_match_share_video`
  - [ ] It adds `programs.players_see_insights boolean not null default true` and a setter in the pattern of `set_program_players_can_share_video`
  - [ ] Both setters check the caller inside and are granted to `authenticated` and `service_role` only, not `anon`
  - [ ] A new database test asserts an existing link reads `true` and that each setter refuses a non-staff caller
  - [ ] The diff does not edit `tests/match-share-links-rls.spec.ts`
- **notes:** Plan step 16. Write the file only, never apply it. Applying needs Cj's go-ahead (plan, Conventions). Do not hand-format the migration.

## T17 · Share popover: choose what a link shows

- **status:** todo
- **model:** opus
- **needs:** T5, T16
- **files:** best guess — `src/components/dashboard/matches/match-detail/share-match-button.tsx`, `src/app/dashboard/matches/(detail)/[matchId]/share-actions.ts`, `src/lib/data/match-share-format.ts`, `tests/share-popover.spec.ts`, `tests/match-share-format.spec.ts`
- **routes:** /dashboard/matches/[matchId]
- **done when:**
  - [ ] Under "On the link", Statistics is a tick box that writes `include_statistics` through the setter from T16
  - [ ] "Open on this playlist" appears only when a playlist visible to players is open, and adds `?pl=` to the copied link the way the film preset does
  - [ ] Nothing is stored for "Open on this playlist": no column, row or action records it
  - [ ] `tests/share-popover.spec.ts` and `tests/match-share-format.spec.ts` gain cases for both, and no assertion is removed from `tests/match-share-enable-action.spec.ts`
- **notes:** Plan step 17; board 6. Same UI conventions as T6. `share-match-button.tsx` (about 840 lines) and `share-actions.ts` are edited again by T25.

## T18 · Return playlists and staff notes on the public link

- **status:** todo
- **model:** fable
- **needs:** T1, T16
- **files:** best guess — `src/lib/data/match-share-server.ts`, `tests/match-share-video.spec.ts` or a new spec beside it
- **done when:**
  - [ ] The public link loader returns the match's playlists that are visible to players, each with its point ids and note, and never a hidden playlist
  - [ ] It returns staff-written notes for the match's points and never a player's reply
  - [ ] It leaves statistics out of its result when the link's `include_statistics` is off
  - [ ] A spec asserts the loader's output for the three cases (statistics on, statistics off, with playlists), with hidden playlists and player notes absent
- **notes:** Plan step 18. This is a public, signed-out read: the filtering is the access rule, so do it in the loader, not in the page. Depends on the T1 and T16 migration files for names only; applying them needs Cj's go-ahead (plan, Conventions).

## T19 · Open playlists on the public page

- **status:** todo
- **model:** opus
- **needs:** T7, T11, T18
- **files:** best guess — `src/app/m/[token]/page.tsx`, the read-only branches of the film components it renders (`film/film-read-only.ts`, `film/film-point-card.tsx`, `film/film-tab.tsx`), `tests/match-share-browser.spec.ts`, `tests/film-read-only-states.spec.ts`
- **routes:** /m/[token]
- **done when:**
  - [ ] `?pl=` on a share link opens that playlist, and a playlist that is gone or hidden opens the normal link view
  - [ ] The card on the public page shows the coach's notes and has no reply box, no Add to playlist and no Edit
  - [ ] The Statistics view is absent from the page when the link leaves statistics out
  - [ ] `tests/match-share-browser.spec.ts` and `tests/film-read-only-states.spec.ts` gain cases for the three behaviours above
- **notes:** Plan step 19; board 9. No phone layout is added, and the Video tab's existing phone behaviour must not regress (plan, Scope). Same UI conventions as T6.

## T20 · Settings: players see Statistics and Visualizations

- **status:** todo
- **model:** opus
- **needs:** T16
- **files:** best guess — `src/components/dashboard/settings/teams/team-policies-card.tsx`, `src/components/dashboard/settings/team-actions.ts`, `src/lib/data/team-settings-server.ts`, a new offline spec for the card
- **routes:** /dashboard/settings/teams/[programId]
- **done when:**
  - [ ] Policies has one switch for whether players see Statistics and Visualizations, reading and writing `players_see_insights`
  - [ ] The server action checks the caller's role itself before calling the setter, and refuses a player
  - [ ] A new offline spec covers the card's row on and off
  - [ ] A spec case asserts the action refuses a player
- **notes:** Plan step 20; board 10, second row. Same UI conventions as T6, plus `reference/settings.md`. The three files are edited again by T27.

## T21 · Apply the team setting for players

- **status:** todo
- **model:** fable
- **needs:** T5, T16
- **files:** best guess — `src/lib/data/match-detail-server.ts`, `src/app/dashboard/matches/(detail)/[matchId]/page.tsx`, `src/components/dashboard/matches/match-detail/report-view.ts`, `tests/report-view.spec.ts`, a loader spec
- **routes:** /dashboard/matches/[matchId]
- **done when:**
  - [ ] For a viewer whose role is player with the team setting off, the Statistics and Visualizations rows do not appear and the page opens on Video
  - [ ] For that viewer the server leaves the statistics and visualization data out of what it passes to the client, rather than hiding it in a component
  - [ ] Staff and personal workspaces are unchanged, and video, every point and every filter stay for the player
  - [ ] `tests/report-view.spec.ts` gains cases for the reduced view set, and a loader spec asserts the stats payload is absent for a player and present for staff
- **notes:** Plan step 21; design Decisions 3 and 6. Player gating is tested at the loader, since hiding is screen-only by decision and the loader is the one place it is real (plan, Test strategy). `match-detail-server.ts` is edited again by T24.

## T22 · Write the per-match settings migration

- **status:** todo
- **model:** fable
- **files:** best guess — `supabase/migrations/<ts>_match_player_settings.sql` (new), a new `tests/database/*.test.mjs`
- **done when:**
  - [ ] The migration creates `match_player_settings` as in design.md (`match_id` primary key, `players_see_statistics`, `players_see_visualizations` nullable meaning "follow the team", `held_from_players boolean not null default false`) with RLS on: workspace members of the match select, nobody writes directly
  - [ ] Writes go through one staff-checked upsert function, granted to `authenticated` and `service_role` only
  - [ ] It adds `programs.players_match_scope text not null default 'all'` with a check for `'all'` and `'own'`, and a setter that checks the caller
  - [ ] A new database test covers a staff upsert, a player reading but refused on write, and another program reading nothing
- **notes:** Plan step 23; design.md "Data model" and "Access rules". The settings live in a side table so the five-place match access rule and its column grants stay untouched. Write the file only, never apply it. Applying needs Cj's go-ahead (plan, Conventions). Do not hand-format the migration.

## T23 · Leave held matches out of Ask for players

- **status:** todo
- **model:** fable
- **needs:** T22
- **files:** best guess — a new migration under `supabase/migrations/` redefining `ask.my_matches()` and `ask.my_match_ids()`, `tests/database/scouting.test.mjs`, the Ask database tests
- **done when:**
  - [ ] A new migration changes `ask.my_matches()` and `ask.my_match_ids()` so a match held from players is left out when the viewer is a player in its program, and is still returned for staff
  - [ ] The scouting branch in those two functions is textually unchanged, and `can_read_match()`, the `matches` SELECT policy and `visible_match_ids()` are not touched
  - [ ] Any grant the two functions held before is re-granted in the same migration if it drops and recreates them
  - [ ] A new database test case shows a held match absent for a player and present for staff, and the five-places agreement check in `tests/database/scouting.test.mjs` is kept, not weakened
- **notes:** Plan step 24. Highest-risk step in the plan: every Ask question runs through these functions. Review the diff with `rls-boundary-reviewer`. Write the file only, never apply it. Applying needs Cj's go-ahead (plan, Conventions). Start from the latest migration that defines the two functions, not from an older copy.

## T24 · Per-match override in the rail

- **status:** todo
- **model:** opus
- **needs:** T6, T21, T22
- **files:** best guess — `src/components/dashboard/matches/match-detail/report-view-switcher.tsx`, a new server action file beside `src/app/dashboard/matches/(detail)/[matchId]/share-actions.ts`, `src/lib/data/match-detail-server.ts`, a new offline spec
- **routes:** /dashboard/matches/[matchId]
- **done when:**
  - [ ] Staff get a quiet control on the Statistics and Visualizations rows that hides or shows that view on this match, written through the staff-checked function from T22 by a server action that checks the caller's role itself
  - [ ] A player sees a lock on a row hidden on this match only, and no row at all when the team setting hides it
  - [ ] The match loader reads the per-match settings and resolves null as "follow the team"
  - [ ] A new offline spec covers the four combinations of team and match setting, as staff and as a player
- **notes:** Plan step 25; boards 4, 7, 7b. Same UI conventions as T6.

## T25 · Hold a match from Share

- **status:** todo
- **model:** opus
- **needs:** T17, T22
- **files:** best guess — `src/components/dashboard/matches/match-detail/share-match-button.tsx`, `src/app/dashboard/matches/(detail)/[matchId]/share-actions.ts`, `tests/share-popover.spec.ts`
- **routes:** /dashboard/matches/[matchId]
- **done when:**
  - [ ] "Who can open it" gains a "Coaches and staff only" choice for staff
  - [ ] Choosing it while a link is on asks first, then turns the link off and sets `held_from_players`
  - [ ] The action checks the caller's role itself and refuses a player
  - [ ] `tests/share-popover.spec.ts` gains cases for the hold and its confirmation
- **notes:** Plan step 26; board 5. Same UI conventions as T6.

## T26 · List the hold's loaders and apply it to the match page and Matches list

- **status:** todo
- **model:** fable
- **needs:** T4, T22
- **files:** best guess — `work/saved-point-folders/05_build/references/held-match-loaders.md` (new), `src/app/dashboard/matches/(detail)/[matchId]/layout.tsx`, `src/lib/data/matches-page-server.ts`, loader specs
- **done when:**
  - [ ] `work/saved-point-folders/05_build/references/held-match-loaders.md` lists every loader that shows or totals a player's matches, each with its file path, the page it feeds, and "applied" or "not yet applied"
  - [ ] For a viewer whose role is player, a held match is not found from the match layout, and under match scope `own` neither is a teammate's match
  - [ ] The Matches list loader leaves those same matches out for a player and returns them for staff
  - [ ] Loader specs assert both surfaces for a player and for staff
  - [ ] No loader other than those two surfaces is changed, and every other one in the list is marked "not yet applied"
- **notes:** Plan step 27, which the plan marks "Not yet sized": the list of loaders behind player-facing totals is not known. This task is discovery first: it commits the list and applies the rule to the two surfaces the plan names. The remaining loaders get their own tasks through /task-add once the list exists (one task per loader if there are more than three). Hiding is in loaders, not RLS (design Decision 6).

## T27 · Settings: which matches players can open

- **status:** todo
- **model:** opus
- **needs:** T20, T22
- **files:** best guess — `src/components/dashboard/settings/teams/team-policies-card.tsx`, `src/components/dashboard/settings/team-actions.ts`, `src/lib/data/team-settings-server.ts`, the card's offline spec from T20
- **routes:** /dashboard/settings/teams/[programId]
- **done when:**
  - [ ] Policies gains a first row choosing which matches players can open: all team matches, or only their own, reading and writing `players_match_scope`
  - [ ] The server action checks the caller's role itself before calling the setter, and refuses a player
  - [ ] The card's offline spec gains the row in both values
  - [ ] A spec case asserts the action refuses a player
- **notes:** Plan step 28; board 10, first row. Same UI conventions as T6, plus `reference/settings.md`.

## T28 · Return note authors' team roles

- **status:** done
- **model:** fable
- **files:** best guess — `supabase/migrations/<ts>_point_note_author_roles.sql` (new), a new `tests/database/*.test.mjs`
- **done when:**
  - [ ] A new migration adds `public.point_note_author_roles(p_match_id uuid)` returning `(user_id uuid, role text)`: for each author of a note on the match's points, their `program_members` role in the match's program, or `'owner'` for the creator of a personal match, and null otherwise
  - [ ] It is `security definer` with `search_path = ''`, returns rows only for points the caller can read (`point_in_my_workspace`, as `point_note_authors` does), and is granted to `authenticated` and `service_role` only
  - [ ] The migration only adds: `point_note_authors` and every existing object are unchanged, and nothing is granted to `anon`
  - [ ] A new database test covers a coach, a player, a personal owner, a non-member author, and a caller outside the workspace getting no rows
- **notes:** Added 2026-12-15 on Cj's call, for T12 (blocked): the fullscreen room needs note authors' roles to show the latest staff note (board D4) and "· Coach" on the opening (O1a). A sibling function, not a change to `point_note_authors`, because changing its result columns means drop and recreate. Write the file only. Cj approved applying it under the add-only rule on the condition that every row goes through `point_in_my_workspace`. After it lands, restore T12's stash fa288cfcf9dd8a11b1c3ffbb953a64800ee3f52a and re-run T12 using these roles.
