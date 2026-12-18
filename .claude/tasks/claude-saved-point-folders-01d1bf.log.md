# Run log — claude/saved-point-folders-01d1bf

Written by `/task-next`. Do not hand-edit — the queue file is yours, this one
is the runner's. Newest entries at the bottom.

## T1 · Write the playlist tables migration — done

**gate:** mechanical pass (first run failed on lint in two untracked scratch scripts in the worktree root, `zz-folders-*.mjs`, not part of the task; moved out and re-run) · completion pass
**changed:** `supabase/migrations/20261215120000_match_playlists.sql` creates `match_playlists` and `match_playlist_items` with RLS, set-based policies on the workspace helpers (scouting matches never shown to players), a same-match trigger, `updated_at` triggers, and `add_match_playlist_points(uuid, uuid[])` returning the count added. `tests/database/match-playlists.test.mjs` adds 21 PGlite tests.
**follow-ups:**

1. Run the Supabase advisors after the migration is applied.
2. Label publish (T15) must re-link items with direct table writes: `add_match_playlist_points` refuses the service role (no `auth.uid()`).
3. Check the migration header's rollback order at `/pr-check`.

## T1 · migration applied

**applied:** 2026-12-15, to production through the Supabase connector as `match_playlists`, under Cj's standing rule for T1, T16 and T22 (add-only: no drop, nothing existing changed, nothing to `anon`). Verified after: RLS on both tables, 4 + 3 policies, grants `authenticated` and `service_role` only. Security advisor: one new WARN, `add_match_playlist_points` is a `security definer` function `authenticated` can call; expected, it checks the caller inside.

## T2 · Write the playlists RLS spec — done

**gate:** mechanical pass · completion pass
**changed:** `tests/match-playlists-rls.spec.ts` (8 tests: staff, a player with the playlist hidden and shown, another program's coach, a claimed-profile opponent, a personal owner, signed out; also `created_by` spoofing and a point from another match). One line in `tests/fixtures/live-db-specs.ts` registers it, which `tests/live-db-target-guard.spec.ts` requires for any spec calling `poolLogins(`. Skips against production; never run live.
**follow-ups:**

1. Run this spec once against a non-production Supabase project with the migration applied before the feature merges.
2. Add a scouting-match case: the eye should open nothing on scouting film.
3. Later tests depend on the playlist the first one creates, so a single filtered test run fails; fine under serial mode.

## T3 · Add the playlists data layer — done

**gate:** mechanical pass · completion pass
**changed:** `src/lib/data/match-playlists-logic.ts` (hand-typed rows, name and note validation, `newPointCount`, `playlistNameFromFilter` built on the Video tab's own `filmListSentence()`), `src/lib/data/match-playlists.ts` (seven `Result<T>` writes; `addPlaylistPoints` is one `add_match_playlist_points` call), `src/lib/data/match-playlists-server.ts` (`getMatchPlaylists`, `cache()`, one query with items embedded), `tests/match-playlists-logic.spec.ts` (8 offline tests).
**follow-ups:**

1. `getMatchPlaylists` logs and returns `[]` on error rather than throwing, so a failed playlist read cannot break the match report. Confirm that is wanted.
2. `removePlaylistPoint` treats zero deleted rows as success (like `unlinkTag`), so a removal row security refused also reads as success.
3. Not run against a live database: the embed and RPC argument names are checked against the migration file only.

## T4 · Load playlists with the match — done

**gate:** mechanical pass · completion pass · widget-states checked (no region, fallback or empty path changed; the provider draws no markup)
**changed:** the match layout runs `getMatchPlaylists` in the same `Promise.all` as `getMatchDetailData` (a failure gives `[]`) and mounts a new `MatchPlaylistsProvider` (`src/components/dashboard/matches/match-playlists-context.tsx`) inside `MatchDataProvider`, keyed by match id. `match-data-provider.tsx` is unchanged, so existing harnesses do not pull in the browser Supabase client. The context layers `useOptimistic` over server-seeded state and exposes the seven writes as `useMatchPlaylists()`. 7 offline tests in `tests/match-playlists-context.spec.ts` with a harness and a mocked client.
**follow-ups:**

1. The playlists read also runs when the page shows the analysis-progress view; one cheap query, leave unless Stage 3c flags it.
2. Later tasks read playlists from `useMatchPlaylists().playlists`.

## T5 · Carry the open playlist in `?pl=` — done

**gate:** mechanical pass · completion pass · widget-states checked (no markup, region or fallback changed)
**changed:** `report-view.ts` gains `PLAYLIST_PARAM`, `parseOpenPlaylist` and `openPlaylistQuery` (pure). `match-report-context.tsx` derives `openPlaylistId` / `openPlaylist` during render from `?pl=` and the loaded playlists, adds `choosePlaylist` and `clearPlaylist` (native `replaceState`; when off Video, the same single `pushState` `selectView("film")` makes, with `pl` in it), and an effect strips a stale `pl`. `match-playlists-context.tsx` gains `useOptionalMatchPlaylists()` because `MatchReportProvider` also mounts on the admin report, the sample match and `/m/[token]`, which have no playlists provider. 8 new cases in `tests/report-view.spec.ts`.
**follow-ups:**

1. T6: do not let a row choose a playlist still being created (`pending-playlist-…` id): once the real row arrives, `pl` reads as unknown and is dropped.
2. T7: a playlist deleted while open is already dropped from the URL; T7 only needs the toast and the fall-back to All points.
3. Steps 17 and 19: `/m/[token]` has no playlists provider, so `?pl=` is dropped there today; T19 must supply the link's visible playlists.
4. T21: `pl` is kept when switching away from Video, so returning reopens it; change `reportViewQuery` if switching away should close it.

## T6 · Add playlist rows under Video in the rail — blocked

**gate:** mechanical FAIL (stopped there; completion review not run)
**reason:** `tests/design-drift.spec.ts` — off-scale `text-[Npx]` count 5 against a seed of 3: two new `text-[12.5px]` in `src/components/dashboard/matches/match-detail/report-playlist-rows.tsx` (lines 129, 607). Snap them to the type scale (12 or 13). Everything else passed (12,413 tests); the subagent's harness screenshots matched boards 3 and 3b.
**stash:** 06cc73da6861655f51663b6ac87eb1881a8e8bbe (`git stash apply 06cc73da6861655f51663b6ac87eb1881a8e8bbe`, then reset T6 to `todo`)
**to know before re-running:** layout not on the boards, chosen by the subagent: rows show only on the Video view of a match with video; a one-line danger-red error under the block; new delete-dialog wording ("Delete this playlist?" / "Removes the playlist from this match, for you and for players." / button "Delete playlist"); counts and caption in the darker contrast grey; tooltip "Options" on the `⋯`.

## T7 · Show an open playlist in the Video tab — blocked

**gate:** mechanical FAIL (typecheck and test; completion review not run)
**reason:** typecheck — `tests/film-point-set.spec.ts(476,24)` and `(531,27)`: TS2559, an object with `shared` / `remainder` / `savedOnly` passed where only `{ playlist? }` is accepted. Tests — 19 failures in existing harness specs that bundle the point list: `point-list-clear-all` (3), `point-list-let-row` (5), `point-list-winner-mark` (8), `film-shot-row-reveal` (3); each times out waiting for the harness page to mount, so the point list's new imports (report context, toast or playlists) likely break those harness bundles. 12,397 other tests passed.
**stash:** f9a08b4a4701723440c5211e522b2938c0207846 (`git stash apply f9a08b4a4701723440c5211e522b2938c0207846`, then reset T7 to `todo`)
**to know before re-running:** layout not on the boards, chosen by the subagent: filters inside a playlist append to the strip after its name; "Clear the cut" in the zero state when a filter empties a playlist; the fullscreen drawer's trigger reads the playlist name; the header count reads "9" when no listed point is playing; toast wording "Playlist deleted" / "“name” is gone, so the video shows all points."; "Playlist note" scrolls the This point card into view until T11.

## T6 · Add playlist rows under Video in the rail — done

**gate:** mechanical pass (re-run) · completion pass · widget-states checked (no skeleton change; empty = All points, plus New playlist for staff; a refused write rolls back with one line)
**changed:** restored stash 06cc73da6861655f51663b6ac87eb1881a8e8bbe and, on Cj's call (2026-12-15), set the two `text-[12.5px]` in `report-playlist-rows.tsx` to `text-[13px]`, the rail rows' body size per `reference/chrome.md`. New `report-playlist-rows.tsx` (nested rows, eye switch, row menu with Rename in place and Delete through `ConfirmDialog`, New playlist in place, board captions; staff from `meta.workspaceKind` / `workspaceRole`); `report-view-switcher.tsx` hangs the rows after the tablist and drops the Video row's wash while a nested row is open. 9 browser tests in `tests/report-playlist-rows.spec.ts` with `tests/fixtures/report-playlist-rows-harness.tsx`.
**follow-ups:**

1. Layout not on the boards, for Cj: rows only on the Video view of a match with video; a one-line red error under the block; delete-dialog wording ("Delete this playlist?" / "Removes the playlist from this match, for you and for players." / "Delete playlist"); counts and captions in the darker contrast grey; `⋯` tooltip "Options".
2. A personal-workspace viewer opening a match they do not own would see staff controls; the database refuses and the change rolls back.

## T7 · Show an open playlist in the Video tab — done

**gate:** mechanical pass (re-run) · completion pass · widget-states checked (no new fetch or region; honest empty state; delete falls back with a toast)
**changed:** restored stash f9a08b4a4701723440c5211e522b2938c0207846 and, on Cj's call (2026-12-15), re-ran it: the first gate's harness failures came from `point-list.tsx` importing the empty-playlist component from `film-empty-state.tsx` (which loads `next/link` and the match-data provider), so the component moved to its own `film/film-playlist-empty.tsx`; two spec type errors fixed. The playlist is layer 5 in `film-list-filters.ts` (a `Set` ANDed during render, match order kept, every other filter still applies); the strip reads "Playlist · name · N of M points · Playlist note" (`applied-filter-strip.tsx` gains `lead`, `actionClears`, nullable `action`); board 3c's empty state; the list trigger names the playlist; deleting the open playlist raises an info toast (`useOptionalToast` for pages with no toast provider). 11 new tests in `tests/film-point-set.spec.ts`.
**follow-ups:**

1. Layout not on the boards, for Cj: filters inside a playlist append after its name in the strip; "Clear the cut" in the zero state when a filter empties a playlist; the drawer trigger reads the playlist name; the header count reads "9" when no listed point is playing; toast "Playlist deleted" / "“name” is gone, so the video shows all points."; "Playlist note" scrolls the This point card into view until T11.
2. `filmHandOffQuery` keeps `?pl=`, so a statistic's "Watch these N points" opens inside the open playlist; it should probably drop `pl`.
3. After "Go to All points" focus falls to `<body>`; it should move to the list's filters trigger.

## T8 · Remove tags from the point card — done

**gate:** mechanical pass · completion pass · widget-states checked (loading skeleton loses its tag pill so it matches the card; empty and error states unchanged)
**changed:** `film-point-card.tsx` loses `TagRow`, the `tags` prop and the dimmed "+ Tag" in the no-point state (its line now "Its result and notes show here once a point plays."); `use-point-notes.ts` loses the tag vocabulary, links and writes and the `point_workspace_id` call; `film-tab.tsx` stops passing tags; `point-notes.ts` loses the tag types and functions. Outside `files:`: `match-report-pending.tsx` drops the tag-pill placeholder; a comment in `match-playlists.ts` no longer names `unlinkTag()`. No spec, migration or tag table touched.
**follow-ups:**

1. `normalizeTagName`, `sameTagName`, `tagSuggestions` and `TAG_MAX_LENGTH` in `point-notes-logic.ts` are now used only by their own spec; remove them with those assertions if wanted.
2. `tests/fixtures/supabase-client-browser-mock.ts` still mocks `point_workspace_id`, which nothing calls now.
3. A doc comment at `film-point-card.tsx:41` still mentions tags.

## T9 · Add a point to a playlist from the card — done

**gate:** mechanical pass · completion pass · widget-states checked (no loading state; empty = header plus New playlist; a refused write reverts with one alert line)
**changed:** new `film/add-to-playlist-menu.tsx`: `AddToPlaylistMenu` (prop-driven over `pointIds`, ready for T10's many points) and `AddToPlaylistButton` (staff only via `canManagePlaylists`, hidden when read-only). `film-point-card.tsx` puts the `ListPlus` glyph between the bookmark and copy link. Menu: header, one row per playlist with "N points in this match" and a tick when the point is in it, then New playlist opening a field plus Create in place ("Starts with this point, hidden from players."). 10 tests in `tests/add-to-playlist-menu.spec.ts` with `tests/fixtures/add-to-playlist-menu-harness.tsx`.
**follow-ups:**

1. Layout not on the boards, for Cj: the tick on rows already holding the point (required by the task); a one-line red alert on a refused write; the menu stays open after a tick or a create; Escape in the name field closes the whole menu; a playlist still being made shows dimmed.
2. The harness screenshot opens the menu from the glyph's left edge; board 1 right-aligns it under the glyph. Check at eyes-on.
3. `FloatMenuItem` is always `menuitemradio`; a multi-select playlist list should be `menuitemcheckbox` (needs a role option in `float-menu.tsx`).
4. T10: pass the cut's ids as `pointIds` and the filter sentence as `suggestedName`.

## T10 · Add many points from a filter — done

**gate:** mechanical pass · completion pass · widget-states checked (no fetch; empty = the New playlist part; a refused add or create reverts with one alert line)
**changed:** `add-to-playlist-menu.tsx` gains a `batch` mode (rows only add; the New playlist field starts open, prefilled) and `AddCutToPlaylist`; T9's gating moves to an exported `usePlaylistWrites()` used by both. `film-filter-strip.tsx` shows "Add N to playlist…" before "· Clear filter" whenever a filter is applied (Saved only included), staff only, name prefilled by `playlistNameFromFilter`. `applied-filter-strip.tsx` gains an optional `extra` action slot (other strips unchanged); `film-tab.tsx` passes the cut's point ids. One `add_match_playlist_points` call per row or Create, proved by a write log in `tests/fixtures/match-playlists-client-browser-mock.ts`. 8 new cases in `tests/add-to-playlist-menu.spec.ts`.
**follow-ups:**

1. Layout not on the boards, for Cj: a row already holding every point is checked and dimmed, and adds nothing; no action on an empty cut or on an open playlist with no filter; after Create the field folds back to the New playlist row.
2. The prefilled name uses the strip's " · " separators ("Second serve · Backhand"); board 2 shows commas ("Serve wide, backhand +1").
3. "All N new" is capitalised where board 2 shows "all 9 new" (the drift check rejects lower case after a middot).
4. A JSDoc block in `add-to-playlist-menu.tsx` now sits above the wrong function.

## T11 · Rebuild the This point card — done

**gate:** mechanical pass · completion pass · widget-states checked (notes loading and error states kept and tested; honest empty states; a failed note save keeps the text)
**changed:** `film-point-card.tsx` rebuilt to the card-row boards: fixed header (icons, "n / N"), the point, a thread that scrolls inside the card, the composer pinned to the foot. Before a point plays in a playlist the card shows the playlist note ("You · Playlist note", "Go to the first point", Edit for staff saving through `setPlaylistNote`); "No playlist note yet" / "Add a note" for staff. New `film/use-playlist-note-request.ts` and `film-tab.tsx` wiring make the strip's "Playlist note" bring the note back over a playing point. 10 tests in `tests/film-point-card.spec.ts` with `tests/fixtures/film-point-card-harness.tsx`. Notes, bookmark, copy link, Add to playlist, prev/next and read-only views kept.
**follow-ups:**

1. A playlist does not record who last edited its note, so the byline always names the creator; fixing it needs a column (e.g. `note_edited_by`).
2. A creator who never wrote a point note has no name to show players; the byline falls back to "Playlist note".
3. Layout not on the boards, for Cj: a player in a playlist with no note gets the ordinary card and no strip action; a failed save reads "The note didn’t save. Try again."; header glyphs drawn disabled before a point plays; "– / N" only while a playlist is open; "Show N earlier notes" stays 12px; Save note is the standard 32px button.
4. The strip's "Playlist note" does nothing visible inside the fullscreen room (no card there); T12 covers fullscreen.
5. `film-tab.tsx` syncs the active point id into a ref by an effect; check it cannot lag a render behind a strip click.

## T12 · Fullscreen: playlist opening and point note — blocked

**gate:** mechanical pass (re-run; the first run's one failure was an unrelated flaky `viz-lightbox-browser.spec.ts:1923`, 3/3 alone) · completion FAIL
**reason:** criterion 2, "its latest staff note", only partly met. `point_note_authors` returns name and photo, no role, so `staffAuthorsOf` counts as staff only the creators of the match's loaded playlists plus a staff viewer. On a team match a coach with no playlist the viewer can see is treated as not staff: their note never shows, and an older known-staff note can show as "the latest" instead. Everything else passed: the O1a opening, the D4 note line, `StickyNote` in the glyph registry, the spec. Fix needs the author's program role from the database (a migration to `point_note_authors` or a sibling), which needs Cj's go-ahead; or Cj accepts the narrower rule.
**stash:** fa288cfcf9dd8a11b1c3ffbb953a64800ee3f52a (`git stash apply fa288cfcf9dd8a11b1c3ffbb953a64800ee3f52a`, then reset T12 to `todo`)
**to know before re-running:** layout not on the boards: the scoreboard and court are hidden while the opening shows; the note does not fade with the chrome; the opening's byline drops "· Coach" (no role loaded); "or pick a point from the list" points at the drawer even when it is closed.

## T15 · Keep playlists through publish and rederive — done

**gate:** mechanical pass · completion pass · widget-states checked (copy change only in the dialog)
**changed:** `apply-session.ts` backs up `match_playlist_items` beside bookmarks and re-links each to the nearest new point by `video_time` through a shared `nearestRelinked`; restore handles backups with and without them; result gains `playlistItemsRelinked`. The rebuild warning in `edit-match-dialog.tsx` now names playlist points ("…the 2 bookmarked points and the 1 playlist point on this match."), counted by `rebuildFor()` in `src/app/api/matches/[matchId]/route.ts`. Doc comment in the rederive handler. 2 new tests in `tests/label-apply-session.spec.ts`.
**also consulted:** `src/components/dashboard/matches/match-actions/edit-match-dialog.tsx` (the rebuild confirmation).
**follow-ups:**

1. A rebuild still deletes playlist points (as it does bookmarks); it now warns first.
2. A playlist deleted between backup and re-link fails the publish (foreign key), as a deleted user does for bookmarks; skipping items whose playlist is gone would fix it.
3. `scripts/label-apply.ts` log lines do not mention playlist items yet.
4. If the playlist count query fails, the rebuild offer is hidden (copies the bookmark behaviour).

## T28 · Return note authors' team roles — done

**gate:** mechanical pass · completion pass
**changed:** `supabase/migrations/20261215200000_point_note_author_roles.sql` adds `public.point_note_author_roles(uuid)` returning `(user_id, role)`: the author's `program_members` role in the match's program, `'owner'` for a personal match's creator, null otherwise; `stable security definer`, `search_path ''`, every row through `point_in_my_workspace` on the same join as `point_note_authors`; execute revoked from `public`, `anon`, granted to `authenticated`, `service_role`. `tests/database/point-note-author-roles.test.mjs`: 10 PGlite tests, including an add-only check of every function and column.
**follow-ups:**

1. A team match's uploader who is not a member of the program reads null, not `'owner'`.

## T28 · migration applied

**applied:** 2026-12-15, to production through the Supabase connector as `point_note_author_roles`, under Cj's add-only rule extended to T28 with the workspace-check condition (read before applying: one `create function`, every row through `point_in_my_workspace`, nothing to `anon`). Verified after: `TABLE(user_id uuid, role text)`, security definer, `search_path=""`, execute for `authenticated` and `service_role` only; `point_note_authors` unchanged.

## T12 · Fullscreen: playlist opening and point note — done

**gate:** mechanical pass (re-run) · completion pass (re-run) · widget-states checked (both overlays ambient over video: loading, empty and a failed read draw nothing)
**changed:** restored stash fa288cfcf9dd8a11b1c3ffbb953a64800ee3f52a and, after T28 landed (Cj, 2026-12-15), re-ran it: staff now comes from `point_note_author_roles` (owner | coach | staff), loaded in the same `Promise.all` as the notes in `point-notes.ts`; the playlist-creator guess is gone; a failed roles read shows no note. New `film/film-room-note.tsx`: the O1a opening (eyebrow, `.text-display` name, note, byline with "· Coach" by role, `advButton` "Play the first point") that goes once a point starts, and the D4 note (text, 18px `PersonAvatar`, name, " · N reply" only when there are replies) on All points and in a playlist. `film-fullscreen.tsx` and `film-tab.tsx` wire them; `StickyNote` added to the glyph registry in `chrome.md`. 11 tests in `tests/film-room-note.spec.ts` with a harness; `supabase-client-browser-mock.ts` answers the new RPC.
**follow-ups:**

1. The opening's "· Coach" only appears when the playlist's creator also wrote a note on this match (roles cover note authors only).
2. Layout not on the boards, for Cj: scoreboard and court hidden while the opening shows; the note does not fade with the chrome; the note sits under the court's default slot until T13 makes it movable.
3. "or pick a point from the list" points at the drawer even when it is closed; the opening could open it.

## T13 · Fullscreen: note placement and Show notes switch — done

**gate:** mechanical pass · completion pass · widget-states checked (unchanged from T12; the switch off draws nothing by choice)
**changed:** `film-room-note.tsx` replaces `roomNoteSlot` with a stack: the note rests 20px under the court card on the scoreboard's left edge, and under the scoreboard when the court is off (T2b, T2c); it moves with `useCornerDrag` (drag, arrow nudges, its own key `film-room:note-anchor`), and its fade follows. `film-fullscreen.tsx` reports the court's rest and holds `notesOn`; `film-room-prefs.ts` remembers it (`film-room:notes-on`) like `courtOn`; `film-transport.tsx` adds a `StickyNote` "Show notes — on/off" switch beside "Show the court". `use-corner-drag.ts` and the three protected specs unchanged. New cases in `tests/film-room-note.spec.ts` with a stack harness.
**follow-ups:**

1. Layout not on the boards, for Cj: the whole note is the drag handle and a plain click on it plays or pauses the film; the note is a tab stop and Space lifts it; the fade switches to the right edge when the note crosses the room's middle; the switch appears only where the room loads notes.
2. No keyboard shortcut for the switch (N would be the obvious one).
3. In a short room (~700px) with the court on, the note's foot can sit within ~30px of the title row.

## T16 · Write the link and team columns migration — done

**gate:** mechanical pass on the third run (runs one and two failed only on unrelated test pages timing out while the machine was overloaded, load 90–158; each failing spec passed alone) · completion pass
**changed:** `supabase/migrations/20261216040000_playlist_link_and_team_setting.sql` adds `match_share_links.include_statistics boolean not null default true` (no direct UPDATE, as `include_video`) and `set_match_share_statistics(uuid, boolean)` mirroring `set_match_share_video` (on a team match, staff or admin only); `programs.players_see_insights boolean not null default true` and `set_program_players_see_insights(uuid, boolean)` mirroring `set_program_players_can_share_video` (audit action `program.details_changed`). Both setters security definer, granted to `authenticated` and `service_role` only. `tests/database/playlist-link-and-team-setting.test.mjs`: 20 PGlite tests incl. an add-only check.
**follow-ups:**

1. The link rule is not binding at insert: a player who may share can still create a link with Statistics on or off; closing it needs a policy change (not add-only). The Share popover (T17) shows the tick only to staff.
2. The team-setting audit uses `program.details_changed`; a dedicated action needs a CHECK constraint change.
3. A null argument stores false (less shown); `players_see_insights` is readable signed out like `players_can_share_video`.

## T16 · migration applied

**applied:** 2026-12-16, to production through the Supabase connector as `playlist_link_and_team_setting`, under Cj's add-only rule (read before applying: two `add column` with constant defaults, two `create function`, grants only on them). Verified after: both columns `boolean not null default true`; all 41 existing links read `true`; `set_match_share_statistics` and `set_program_players_see_insights` callable by `authenticated` and `service_role` only, as their models.

## T17 · Share popover: choose what a link shows — done

**gate:** mechanical pass · completion pass · widget-states checked (no loading state of its own; the playlist row is optional; save errors use the existing one-line note)
**changed:** `share-match-button.tsx`: Statistics under "On the link" is a tick box (staff on a team match; a sharer who is not staff sees it read-only with "Team staff only"); "Open on this playlist" with the playlist's name appears when a visible playlist is open and Video is on the link, local state only, ticked by default. `share-actions.ts`: `setMatchShareStatistics` calls `set_match_share_statistics` as the user. `match-share-format.ts`: `withPlaylistShare` adds `tab=film&pl=` and keeps a film preset. `match-share-server.ts` (outside `files:`) returns `include_statistics` and `canShareStatistics`. New cases in `tests/share-popover.spec.ts` and `tests/match-share-format.spec.ts`; existing popover assertions adjusted, none removed; `match-share-enable-action.spec.ts` untouched.
**follow-ups:**

1. Until T18/T19, the public page ignores `include_statistics` and `?pl=`.
2. A sharer who is not staff can still reset Statistics to on by turning the link off and on (insert policy unchanged, see T16).
3. `match-share-format.ts` (pure) now imports `PLAYLIST_PARAM` from `match-detail/report-view.ts`; check it stays server- and client-safe.
4. Layout not on the boards: the read-only Statistics row for a player sharer; the playlist row also needs Video ticked.

## T18 · Return playlists and staff notes on the public link — done

**gate:** mechanical pass · completion pass
**changed:** `getSharedMatchData` (`match-share-server.ts`) gains `includesStatistics`, `playlists` ({id, name, note, pointIds}; visible only; none on scouting film) and `staffNotes` ({id, pointId, body, createdAt, author: {name, initials, avatarUrl}}; no user ids), both only when video is shared. Staff = owner | coach | staff in `program_members` for the match's program, or the creator of a personal match, read directly (the role RPCs return nothing to the service role). With statistics off, `statsResult` and `summary` are null and unused `points` are dropped. Pure rules in `match-share-format.ts`; offline spec `tests/match-share-playlists.spec.ts` (10 cases, incl. dropped query filters still filtered). Live FKs for the PostgREST embeds confirmed by SELECT; the embeds have not run against the live API.
**follow-ups:**

1. T19: hide the Statistics view when `includesStatistics` is false (also the case with nothing else on the link); look `?pl=` up in `data.playlists`; group `staffNotes` by `pointId` for a read-only card.
2. Check `opengraph-image.tsx` and `generateMetadata` print no statistic for a link with statistics off.
3. Playlist and note reads fail closed to none with a console log; worth a look at `/pr-check`.
4. Eyes-on must open a real shared link to prove the new embeds.

## T19 · Open playlists on the public page — done

**gate:** mechanical pass · completion pass · widget-states checked (rail rows seeded on the server; card notes always ready; no-view-left shows the unavailable pane)
**changed:** `/m/[token]` wraps the report in a new `ReadOnlyMatchPlaylistsProvider` (refuses every write, never makes a Supabase client) fed by the link's visible playlists, so `?pl=` opens a playlist and an unknown one falls back. The card shows the link's staff notes read-only (`sharedNotesThread`; reply box only when `onSend` exists); no Edit, Add to playlist, bookmark, eyes or menus on the link. Statistics view and row absent when `includesStatistics` is false (`sharedReportViews` / `sharedDefaultView`: Statistics, else Video, else Visualizations). Offline cases in `tests/film-read-only-states.spec.ts` with `tests/fixtures/shared-link-film-harness.tsx`; live cases in `match-share-browser.spec.ts` (skip against production).
**follow-ups:**

1. A valid link with no view left (statistics off, nothing else ready yet) shows the existing "That link isn't valid" pane; Cj to choose wording.
2. Run `match-share-browser.spec.ts` against a non-production project.
3. Layout not on the boards: no thread on a point with no notes; a writer with no name prints "Staff"; the playlist note's byline reads "Playlist note" (the link carries no creator); fullscreen's note overlay is not fed on the link.

## T20 · Settings: players see Statistics and Visualizations — done

**gate:** mechanical pass · completion pass

**changed:** Team Policies card gains a "Players see Statistics and Visualizations" switch (after "Who can create events"), reading `programs.players_see_insights` through `team-settings-server.ts` and writing it with the new `setPlayersSeeInsights` action. The action resolves the caller's own membership and refuses a player or non-member (`src/lib/workspace/players-see-insights.ts`) before calling `set_program_players_see_insights`. `admin-team-server.ts` and an admin spec fixture read the column too, because they share the program type. New spec `tests/team-policies-insights.spec.ts` (card on/off, refusal rollback, action refuses player and non-member, staff reach the RPC) with harness `tests/fixtures/team-policies-card-harness.tsx`.

**follow-ups:**

1. The row reads "The default for every match. Staff always see them."; board 10's "A coach can change one match from its rail." should return when T24 adds the per-match override. The board draws a "Yes" menu; the task asked for a switch.
2. The share-video row in the same card doesn't catch a rejected call; add `.catch(actionRejected)` when T27 edits the card.
3. Nothing acts on the setting until T21.

## T21 · Apply the team setting for players — done

**gate:** mechanical pass · completion pass

**changed:** `insightsHiddenForViewer()` (`src/lib/workspace/players-see-insights.ts`) is true only when the match has a program, the viewer's role on that program is player, and `players_see_insights` is false. `match-detail-server.ts` embeds the setting in the match read and adds `loadMatchDetailForViewer()`; `getMatchDetailData` (still `cache()`-wrapped) uses it with the role taken from `getWorkspaceContext().available` for the match's program. For a gated player the loader sends no `statsResult`, `insights`, `keyMoments` or `kpiHistory`, and the page skips saved views; points, let points, band settings, playlists and video stay. `statsPublished` keeps the analysis gate the same. `report-view.ts` adds `memberReportViews()` and clamps `resolveDefaultView` to offered views, so the rail shows only Video and opens there. `loadMatchDetail()` (admin, sample) is unchanged. Specs: six new cases in `tests/report-view.spec.ts`; new offline `tests/match-detail-player-gating.spec.ts`.

**follow-ups:**

1. Non-members (claimed opponents, admins) are not gated; the task said "role is player". One line in `insightsHiddenForViewer` if they should be.
2. Ask, the Matches list and other statistics surfaces still show figures to a gated player (design's known Phase 3 limits).
3. For T24: a per-match hide shows a lock, so `memberReportViews` may need a locked-row notion and `insightsHidden` may need to split into statistics and visualizations.
4. Not seen in a browser; `/pr-check` eyes-on needs a player on a team with the switch off.

## T22 · Write the per-match settings migration — done

**gate:** mechanical pass · completion pass

**changed:** New migration `supabase/migrations/20261216120000_match_player_settings.sql` (written only, not applied by the task): table `match_player_settings` (match_id pk, nullable `players_see_statistics` / `players_see_visualizations`, `held_from_players` default false) with RLS, select for the match's workspace via `user_program_ids()` or a personal match's creator, no direct writes; `set_match_player_settings()` staff-checked upsert; `programs.players_match_scope` ('all'|'own', default 'all') with staff-checked, audited `set_program_players_match_scope()`. Functions granted to authenticated and service_role only. New PGlite test `tests/database/match-player-settings.test.mjs` (21 cases).

**follow-ups:**

1. Per-match settings changes write no audit row; adding an action needs the audit check constraint dropped and re-added.
2. The upsert replaces all three values (null = follow the team); personal matches and platform admins are refused.
3. `tests/database/README.md` has no entry for this test or the two earlier playlist tests.

## T22 · migration applied

Applied to production through the Supabase connector as `match_player_settings` (purely additive, per Cj's standing rule for T1/T16/T22). Verified: RLS on, one policy, authenticated holds SELECT only, both setters executable by authenticated and service_role only (not anon), all 1958 programs read `players_match_scope = 'all'`.

## T23 · Leave held matches out of Ask for players — done

**gate:** mechanical pass · completion pass

**changed:** New migration `supabase/migrations/20261216140000_ask_held_matches.sql` (written, NOT applied; waits for Cj's yes). `create or replace` of `ask.my_matches()` and `ask.my_match_ids()` with the live bodies plus one trailing `and not exists (… match_player_settings … held_from_players …)` conjunct: in team scope a held match is left out unless the viewer is owner, coach or staff of the match's program; personal scope unchanged. Scouting branch byte-identical; `can_read_match()`, the `matches` policy and `visible_match_ids()` untouched; grants (ask_reader only) kept and restated. Live drift: `my_matches` live = `20261128120000` minus in-body comments; `my_match_ids` live = `20261125190000`. Eight additive cases in `tests/database/scouting.test.mjs` (96/96; 0 lines removed).

**follow-ups:**

1. Apply needs Cj's go-ahead; it replaces two function bodies, no table lock.
2. `rls-boundary-reviewer` pass is due at `/pr-check` (task notes asked for it).
3. AGENTS.md "change all five together" could note the two Ask functions also carry the hold conjunct the other three do not.
4. Ask prompt and MCP copy don't tell a player that held matches are left out.
5. The hold also covers the player who played or uploaded the match.

## T24 · Per-match override in the rail — done

**gate:** mechanical pass · completion pass

**changed:** `playerViewAccess()` / `insightAccessForViewer()` (`src/lib/workspace/players-see-insights.ts`) resolve each view as open, locked or absent: match override wins, null follows the team; team shows + match hides = locked row; team hides = no row unless the match shows it. The signed-in match read embeds `match_player_settings` (`VIEWER_MATCH_DETAIL_COLUMNS`); share and service-role reads don't. A locked or absent Statistics withholds stats, insights, key moments and KPI history; a locked or absent Visualizations skips saved views (points and shots stay for Video). Staff get an eye switch on both rows (`report-view-switcher.tsx`) and the board-4 note line; players get a disabled lock row. New action `player-view-actions.ts` `setMatchPlayerView()` checks the caller's role on the match's team and preserves the untouched values and the hold flag. Picking the team's value stores null. Team Policies row restored to the board's "A coach can change one match from its rail." New spec `tests/match-player-views.spec.ts` (29) and harness; gating and report-view specs updated.

**follow-ups:**

1. The `match_player_settings` embed is untested against production; if PostgREST refused it, every signed-in team match page would fail. Eyes-on as a coach and a player first.
2. Visualizations' points and shots still reach a player locked out of it (the Video view needs them).
3. The staff eye also appears on scouting film, where players can't open the match anyway.
4. Wording written by analogy beyond the boards: the "shown on this match only" line, the two-view sentence, the eye tooltips.

## T25 · Hold a match from Share — done

**gate:** mechanical pass · completion pass

**changed:** Share popover gains a "Coaches and staff only" rung under "Who can open it" for staff of the match's team (not personal matches, scouting film or players). With a link on, choosing it asks first ("Hold this match from players? The link turns off and stops working for everyone who has it." · Keep link / Turn off and hold). New `setMatchHeldFromPlayers()` in `share-actions.ts`: role check, then link delete, then `held_from_players` write; a failed write after the link went off is reported, not hidden. Releasing never turns a link back on. The read-and-preserve write moved to new `src/lib/data/match-player-settings-write.ts`, now shared with T24's `setMatchPlayerView`. `match-share-server.ts` exposes the current hold to team staff only. 11 new cases in `tests/share-popover.spec.ts`.

**follow-ups:**

1. A held match isn't hidden from players anywhere yet: Ask after T23's migration is applied, pages after T26.
2. `enableMatchShare` doesn't refuse a held match on the server.
3. Board 5's rail card ("Held from players") is not built; no task asks for it.
4. Two-rung popover keeps its old copy ("Everyone on the team can open it", "No sign-in needed"); the board's copy shows only in the staff three-rung version. Cj to decide.
5. Confirmation and error wording written without a board.
6. Choosing "Anyone with the link" while held releases the hold and turns a new link on (not drawn).

## T23 · migration applied

Applied to production through the Supabase connector as `ask_held_matches` on Cj's yes (2026-12-16). Bodies applied without in-body `--` comments, as the earlier live versions were. Verified: both functions still SECURITY DEFINER, STABLE, `search_path=""`, execute held by `ask_reader` only (plus owner), both carry the hold conjunct. No match is held yet (0 rows), so Ask answers are unchanged until staff hold one.

## T26 · List the hold's loaders and apply it to the match page and Matches list — done

**gate:** mechanical pass · completion pass

**changed:** New pure rule `src/lib/workspace/players-match-access.ts` (`matchKeptFromViewer`, `playedInMatch`, `playersMatchScope`): for a viewer whose role on the match's program is player, a held match is kept out, and under scope `own` so is a match they didn't play in (seat id in `my_player_ids()`, or an unseated row they created; never scouting). Match page: the cached viewer read embeds `held_from_players` and `players_match_scope` and returns null first, so layout, page and metadata all `notFound()`; `MATCH_DETAIL_COLUMNS` (share loader) unchanged. Matches list: query moved from `(list)/page.tsx` into `loadMatchesListRows()` in `matches-page-server.ts`, which filters for a team player before counting; staff and personal selects unchanged. Inventory `work/saved-point-folders/05_build/references/held-match-loaders.md`: 40 loaders, 2 applied, 38 not yet applied. New `tests/matches-list-player-hold.spec.ts`; gating spec extended.

**follow-ups:**

1. Decide whether the uploader counts as "own" under scope `own` (activity tray and ready mail still link to a match the uploader can't open).
2. Ask handles the hold only, not scope `own` (new migration needed).
3. `/m/[token]` still opens for a player under scope `own`, and for a held match whose link wasn't turned off through Share.
4. Player and coach will see different records for the same teammate once totals apply the rule.
5. The layout's presence read is unfiltered, so a player whose every match is kept may see a list skeleton before the day-zero page.
6. Suggested tasks for the 38 unapplied loaders (text only): A by-id side doors (video URL, ball paths, page hint, breadcrumb, `getTeamSingleMatch`, drawer stats); B team home; C roster totals; D player profile; E KPI baseline; F opponents (+ MCP `opponent_scouting`); G Ask scope `own` + tag/starter options; H search palette; I wizard lookups; J schedule (behind `SCHEDULE_ENABLED`); K support picker and uploader-only paths after question 1; L `/api/team-insight`.
7. The new list and detail embeds were not run against production (both foreign keys exist and are unique; offline specs only).

## T27 · Settings: which matches players can open — done

**gate:** mechanical pass · completion pass

**changed:** Team Policies gains "Which matches players can open" ("Their own matches are always theirs to open.") as a pill `MenuSelect`: "Every team match" / "Only their own", reading and writing `programs.players_match_scope`. Placed third, as on board 10 (after upload and events, before the Statistics switch). New `setPlayersMatchScope()` in `team-actions.ts` resolves the caller's membership and refuses a player or non-member before `set_program_players_match_scope`; bad values refused. Saves on change; a refusal steps the menu back with the reason. `team-settings-server.ts` and `admin-team-server.ts` read the column; `team-detail.tsx` passes it. T20 follow-up: the share-video row now catches a rejected call. 10 new cases in `tests/team-policies-insights.spec.ts`.

**follow-ups:**

1. The Settings › Teams skeleton (`settings-pending.tsx` ~L1222) lacks this row and T20's switch, so the Policies card grows when the page loads.
2. Board 10 draws the Statistics row as a "Yes" menu; code keeps T20's switch.
3. The refusal text is shared with the insights switch ("Only team staff can change what players see."); a separate helper if it should differ.
4. Option hints ("Players open any match the team has" / "Players open the matches they played in") written without a board; T26's "own" also counts an unseated match the player created.
