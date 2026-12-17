# Held matches and match scope: the loaders

Plan step 27, task T26. Written 2026-12-16 from a sweep of every reader of
`matches`, `match_stats`, `match_stats_with_percentages`, `points`, `shots`,
the match RPCs and the `ask.*` views in `src/` and `supabase/functions/`.

## The rule

> **Superseded 2026-12-17.** Row security now applies both rules:
> 20261217120000 put the hold in the `matches` read policy,
> `visible_match_ids()` and `can_read_match()` (`kept_from_me_ids()`). The
> scope was added there too (20261217140000) and then removed with the whole
> setting (20261217160000), so only the hold remains. Every RLS-scoped reader below is covered by
> the database, so the "not yet applied" column no longer means a leak. What
> still needs a loader is a **service-role** reader (it reads past RLS), and
> the two edge functions that authorise by uploader now read as the caller.
> The table is kept as the record of the sweep.

A team keeps a match from its **players** in two ways. When this sweep was
written row security applied neither (design Decision 6), so every loader
below had to.

- **Held:** `match_player_settings.held_from_players = true`. No row is not
  held. A held match is kept from every player, the ones who played in it
  included.
- **Scope:** `programs.players_match_scope = 'own'`. A player sees only the
  matches they played in.

The rule is one pure module, `src/lib/workspace/players-match-access.ts`:

- `matchKeptFromViewer({ matchProgramId, role, held, scope, playedIn })`.
  True only for a reader whose role **on the match's own program** is
  `player`. Owner, coach and staff see everything. A personal match
  (`program_id` null) is never kept. A reader who is not a member of the
  program (role null: someone who claimed the opponent's profile) is
  unchanged.
- `playedInMatch(row, myPlayerIds, viewerId)`:
  1. `player1_id` or `player2_id` is one of the viewer's player ids
     (`my_player_ids()`: their login and every roster profile they claimed);
  2. else, a row with neither seat id whose `created_by` is the viewer;
  3. never a scouting match.
  Uploading a teammate's match is not playing in it.

A loader that applies the rule needs three facts per match: the hold (embed
`match_player_settings(held_from_players)`), the team's scope
(`programs.players_match_scope`) and, under 'own', the viewer's player ids
(`getMyPlayerIds`).

## Applied (2)

| # | Loader | Feeds | How |
|---|---|---|---|
| 1 | `src/lib/data/match-detail-server.ts` · `getMatchDetailData` → `loadMatchDetailForViewer` (`matchIsKeptFromViewer`) | `/dashboard/matches/[matchId]`: `layout.tsx`, `page.tsx` and `generateMetadata` share the one cached read | The hold and the scope ride on the row's existing embeds. A kept match returns null before any other read, so the layout and the page call `notFound()`. |
| 2 | `src/lib/data/matches-page-server.ts` · `loadMatchesListRows` | `/dashboard/matches` (`(list)/page.tsx`), team scope | A player's read embeds the two facts on the list's one query and drops kept rows before anything is counted or enriched. Staff's read is unchanged. |

## Not yet applied (38)

"Reach" says how a team player gets there. **Player** is any player of the
team; **uploader** is only a player who created the match.

### Match report: other reads of one match by id

These run beside or after loader 1. On the match page a kept match is already
not found, but each also answers on its own to a request that names the id.

| # | Loader | Feeds | Shows | Reach | Status |
|---|---|---|---|---|---|
| 3 | `src/lib/data/match-page-hint-server.ts` · `getMatchPageHint` | `(detail)/[matchId]/layout.tsx`, picks the skeleton | Whether the match exists and its analysis state. A kept match flashes a skeleton before not-found. | Player | not yet applied |
| 4 | `src/app/dashboard/header.tsx` (browser client) | Breadcrumb on `/dashboard/matches/[id]` | Player names and tournament of the match in the address, a kept one included | Player | not yet applied |
| 5 | `src/lib/data/match-video-server.ts` · `getMatchVideo`, through `src/lib/services/match-video/access.ts` · `authorizeMatchVisibility` | Match page Video, `film-tab.tsx`, `use-attachment-playback.ts`, `/api/ask/show` | A signed video URL for any match the reader's row security returns | Player | not yet applied |
| 6 | `src/app/api/matches/[matchId]/ball-paths/route.ts` → `src/lib/services/splitstep/ball-paths-access.ts` · `handleGetBallPaths` | Film and Statistics lob keys | Shot paths of one match | Player | not yet applied |
| 7 | `src/lib/data/match-playlists-server.ts` · `getMatchPlaylists` | `(detail)/[matchId]/layout.tsx` | Playlists of one match | Player | not yet applied |
| 8 | `src/lib/data/match-share-server.ts` · `getMatchShareState` | `(detail)/[matchId]/page.tsx`, Share menu | Share-link state of one match | Player | not yet applied |
| 9 | `src/lib/data/point-notes.ts` · `loadMatchNotes`; `film/use-point-notes.ts`; `film/film-tab.tsx` (`point_bookmarks`) | Video view | Notes and bookmarks on one match's points | Player | not yet applied |
| 10 | `src/components/dashboard/matches/match-detail/verification-watch.tsx` (browser client) | `statistics-view.tsx` | `verified` of one match | Player | not yet applied |
| 11 | `src/app/dashboard/matches/(detail)/[matchId]/page.tsx` (inline `matches` read) | Gate in front of the vendor reconcile | Existence only | Player | not yet applied |
| 12 | `src/lib/data/match-stats-server.ts` · `getMatchKpiHistory` | Match page KPI strip, through loader 1 | **Totals:** baseline and sparklines over the seated player's other matches, with no program filter. Held matches count toward it. | Player | not yet applied |
| 13 | `src/components/dashboard/matches/drawer-sections.tsx` (browser client) | Match peek drawer on the schedule's event pages | `match_stats_with_percentages` of one match | Player | not yet applied |

### Home (team workspace)

| # | Loader | Feeds | Shows | Reach | Status |
|---|---|---|---|---|---|
| 14 | `src/lib/data/home-feed-server.ts` · `getHomeFeed`, `summarize` | `/dashboard/team`: title, Latest matches, a player's "Your matches" and team list | **List and totals:** latest rows with thumbnails, analysing and analysed counts, last-five form, match count | Player | not yet applied |
| 15 | `src/lib/data/home-player-numbers-server.ts` · `getPlayerHomeKpis` | `/dashboard/team`, "Your numbers" | **Totals:** the player's season KPIs. Own matches only, so the scope does not matter, the hold does. | Player | not yet applied |
| 16 | `src/lib/data/team-roster-server.ts` · `getRosterData` | `/dashboard/team/roster`; `/dashboard/team` players table | **Totals** per teammate: record, last match, measures | Player | not yet applied |
| 17 | `src/lib/data/team-home-server.ts` · `getTeamHomePresence`, through `src/lib/workspace/presence-server.ts` | `src/app/dashboard/layout.tsx`, day zero or not | Whether the team has any match. A player whose every match is kept still reads "has matches". | Player | not yet applied |
| 18 | `src/lib/data/team-home-server.ts` · `getTeamHomeData` | `POST /api/team-insight` (no caller in `src/`; any member may post) | **Totals:** season counts, KPIs and record, written into an AI claim | Player | not yet applied |

### Player profile

| # | Loader | Feeds | Shows | Reach | Status |
|---|---|---|---|---|---|
| 19 | `src/lib/data/player-profile-server.ts` · `getPlayerMatchSides`, `getPlayerProfile` | `/dashboard/team/roster/[playerId]`; also feeds 15, 20, 21 and 24 | **List and totals:** one player's matches, matches played, form, record. A teammate's page too. | Player | not yet applied |
| 20 | `src/lib/data/player-season-server.ts` · `getPlayerSeason`, `getPlayerSeasonCourts`, `loadPlayerSeason` | `/dashboard/team/roster/[playerId]` Statistics and Visualizations | **Totals:** season statistics and court charts (`match_stats_with_percentages`, `season_points`, points and shots). The points cache is keyed per viewer. | Player | not yet applied |
| 21 | `src/app/api/player-insight/route.ts` | Profile insight card | **Totals** written into an AI claim, for a roster player or an opponent | Player | not yet applied |

### Opponents and head to head

| # | Loader | Feeds | Shows | Reach | Status |
|---|---|---|---|---|---|
| 22 | `src/lib/data/team-opponents-server.ts` · `getTeamOpponents` → `src/lib/data/opponents-load.ts` · `loadTeamOpponents` | `/dashboard/opponents` (team) | **List and totals:** record per opponent, team totals | Player | not yet applied |
| 23 | `src/lib/data/opponent-profile-server.ts` · `getOpponentRows` | `/dashboard/matches?versus=` cut on the Matches list | Which matches an opponent's link lists. Rows the list no longer holds simply do not match. | Player | not yet applied |
| 24 | `src/lib/data/opponent-profile-server.ts` · `getOpponentProfile`, `getOpponentSeason`, `getOpponentSeasonCourts` (with `src/lib/data/scouted-player-server.ts` · `loadScoutedSeason`) | `/dashboard/opponents/[playerId]` | **List and totals:** meetings, head-to-head record, the opponent's season from their seat | Player (film is staff only by row security) | not yet applied |

### Schedule

`/dashboard/team/schedule` renders `ComingSoonPage` while `SCHEDULE_ENABLED`
is off, so these are behind the flag today. They are built and will be live
when it is turned on.

| # | Loader | Feeds | Shows | Reach | Status |
|---|---|---|---|---|---|
| 25 | `src/lib/data/schedule-server.ts` · `getProgramSchedule`, `eventDetailFrom` / `getEventDetail` | `/dashboard/team/schedule`, `/dashboard/team/schedule/[eventId]` and their drawers | **List and totals:** event lines with scores, dual record, lines analysed | Player | not yet applied |
| 26 | `src/lib/data/event-team-totals-server.ts` · `getEventTeamTotals` | `/dashboard/team/schedule/[eventId]` | **Totals:** an event's team statistics | Player | not yet applied |
| 27 | `src/lib/data/single-match-server.ts` · `getTeamSingleMatch` | `/dashboard/team/schedule/single/[matchId]`, `/dashboard/team/upload?match=` | One match by id | Player | not yet applied |

### Ask

| # | Loader | Feeds | Shows | Reach | Status |
|---|---|---|---|---|---|
| 28 | `ask.my_matches()` / `ask.my_match_ids()` (SQL), read by `src/lib/services/ask/ask.ts` and `show.ts` through `ask_run_query` / `ask_run_team_query` | `POST /api/ask`, `POST /api/ask/show`; every `ask.*` view | **List and totals:** every Ask answer | Player | not yet applied. T23's migration `20261216140000_ask_held_matches.sql` is written and **not applied**; it handles the hold only, **not scope 'own'**. |
| 29 | `src/lib/data/ask-server.ts` · `getAskTagOptions`, `getAskStarterOptions` | `/dashboard/team/ask`; `/api/ask` (tag check, "no matches" decision) | **List:** tag chips naming opponents, events and matches, read straight from `matches` | Player | not yet applied |
| 30 | `src/lib/data/ask-server.ts` · `getAskPageSeats` | `/api/ask` | Seats for match ids the Ask SQL already returned | Player | not yet applied (follows 28) |
| 31 | `src/app/api/ask/show/route.ts` (`readPoints`, `readGames`, `readFilm`) | Ask "Show me" | Points and video of matches from the re-run Ask scope | Player | not yet applied (follows 28 and 5) |
| 32 | `src/lib/data/ask-server.ts` · `getAskConversations`, `getAskConversation`, `getAskPins` | Team Ask page; `/dashboard/team` pin card | Stored answer text, which can name a match held afterwards | Player (own rows) | not yet applied |

### MCP (`POST /api/mcp`; the same toolbox runs in `/api/ask` agent mode)

| # | Loader | Feeds | Shows | Reach | Status |
|---|---|---|---|---|---|
| 33 | `src/lib/services/mcp/server.ts` · `list_matches`, `run_query`, `find_points`, `ask`, `open_visualization` | The player's own Claude | **List and totals** over the `ask.*` views | Player | not yet applied (follows 28) |
| 34 | `src/lib/services/mcp/server.ts` · `get_match` → `src/lib/services/mcp/user-reads.ts` · `matchReport` | The player's own Claude | One match: statistics, summary, key moments, links. Gated by the Ask scope first. | Player | not yet applied (follows 28) |
| 35 | `src/lib/services/mcp/server.ts` · `opponent_scouting` → `user-reads.ts` · `teamOpponents` → `loadTeamOpponents` | The player's own Claude | **Totals:** record per opponent, from the TypeScript loader (22), not from Ask SQL. T23 does not reach it. | Player | not yet applied |

### Search

| # | Loader | Feeds | Shows | Reach | Status |
|---|---|---|---|---|---|
| 36 | `src/components/dashboard/search/search-command-palette.tsx` (browser client) | ⌘K in the dashboard header | **List:** matches of the active team by name | Player | not yet applied |

### Upload wizard and match editing

| # | Loader | Feeds | Shows | Reach | Status |
|---|---|---|---|---|---|
| 37 | `src/lib/wizard/actions.ts` · `opponentsPlayed`, `yourEvents`, `playerStyleFromMatches`, `opponentRosterForLine` (with `headToHeadRows`) | Upload wizard's Details step: type-ahead and meeting counts | **List and counts** from the team's matches: opponents played, event names, prior meetings | Player who may upload | not yet applied |
| 38 | `src/lib/matches/edit-match-suggestions.ts` · `editMatchSuggestions`, `playerStyleFor` | Edit match dialog | Hand and backhand known from the team's matches | Uploader | not yet applied |

### Support, activity and mail

| # | Loader | Feeds | Shows | Reach | Status |
|---|---|---|---|---|---|
| 39 | `src/lib/data/support-server.ts` · `getRecentMatchesForSupport` | Support dialog's match picker | **List:** matches the viewer created or played in, held ones included | Player | not yet applied |
| 40 | `src/lib/data/activity-server.ts` · `getActivityFeed`, `getElsewhereWork`; `src/lib/services/notifications/analysis-mail.ts` · `notifyAnalysisOutcome`, `notifyAnalysisVerified`; `src/app/api/matches/[matchId]/route.ts` `GET`; `src/hooks/use-match-stats-ready.ts` | Header activity tray; "analysis ready" and "verified" mail; Edit match dialog; the wizard's success step | One match the viewer **uploaded**: names, progress, a link | Uploader | not yet applied |

## Looked at and left out

Nothing to apply, because no team player reads a team match through them.

- **Public share pages** (`/m/[token]`, its Open Graph image,
  `/api/share/[token]/verification`): `match-share-server.ts` ·
  `getSharedMatchData`, `sharedMatchVerifiedAt`; `match-video-server.ts` ·
  `getSharedMatchVideo`. No session, so there is no player to apply the rule
  to: whoever holds the link reads the match. T25 turns the link off when
  staff hold a match from Share; a link is otherwise untouched by a hold or
  by scope 'own'. Not a loader to change, but a product question (see below).
- **Personal workspace only** (`program_id is null`, or the route redirects a
  team workspace): `personal-matches-server.ts`, `personal-kpis-server.ts`,
  `personal-opponents-server.ts`, `performance-server.ts`,
  `home-recent-data.ts` with `(home)/recent-activity.tsx`,
  `home-serve-data.ts`, `home/new-reports-subline.tsx`,
  `finished-match-count-server.ts`, `usage-server.ts` ·
  `getPersonalUsageMatches`, `/api/home-insight`, `/dashboard/ask`,
  `services/ask/arrival.ts`, `matches/new/page.tsx` · `viewerHasNoMatches`.
- **Staff only by a role gate:** `scouting-refill-server.ts`,
  `schedule-server.ts` · `getUploadQueue`, `lib/schedule/actions.ts`,
  `lib/schedule/attach-line.ts`, `lib/schedule/writes-server.ts`,
  `opponents-server.ts` · `getOpponentDirectory`, `setup-progress-server.ts`
  (team branch).
- **Scouting film:** row security already keeps it from players.
- **Helpers that take ids from a caller** and so follow it:
  `match-analysis-server.ts`, `match-verification-server.ts`,
  `match-thumbnails-server.ts`, `serve-shots-by-match.ts`,
  `season-points-cache.ts`, `enrichMatches` / `withRosterProfiles` /
  `withViewerSide`, `add-video-server.ts` (redirect only for a team match).
- **No match data:** `roster-rows-server.ts`, `roster-server.ts`,
  `team-settings-server.ts`, `saved-views-server.ts`, `viz-bands-server.ts`,
  `usage-server.ts` · `getProgramUsage` (hours; the SQL of
  `program_usage_by_member` was not read).
- **Writes:** `match-player-settings-write.ts`, `match-playlists.ts`,
  `share-actions.ts`, `report-issue-actions.ts`, `useUploadMatchWizard.ts`,
  `PATCH`/`DELETE /api/matches/[matchId]`, the thumbnail upload, MCP
  `update_match` and `prepare_video_upload`.
- **Admin console, label console, service-role pipeline, sample match:**
  `admin-*-server.ts`, `app/admin/**`, `labels-server.ts`, `label-*`,
  `practice-server.ts`, `services/labels/*`, `services/splitstep/*`,
  webhooks, cron, the three edge functions, `src/lib/sample-match/*`.
- **No caller found:** `match-stats-server.ts` · `getPlayerAverageStats`;
  `opponents-server.ts` · `getOpponentsPlayed`, `getOpponentDetail`,
  `getOpponentPlayerProfile`, `getConferenceTable`;
  `personal-activity-server.ts`; `match-thumbnails-server.ts` ·
  `getMatchThumbnailUrls`.

## Open questions the list raised

1. **A player who uploads a teammate's match under scope 'own'** has not
   played in it, so it is not found for them and leaves their Matches list
   the moment it is saved, while the activity tray and the "ready" mail (40)
   still point at it. Either count the uploader as "own", or accept it and
   apply the rule to 40.
2. **Ask and scope 'own':** T23's migration covers the hold only.
3. **A share link** to a match keeps working for a player under scope 'own',
   and for a held match whose link was not turned off through Share.
4. **Totals that mix matches** (12, 16, 19, 20, 22): leaving a held match out
   changes a number a player and a coach both read, so the two will see
   different records for the same teammate. That is what the plan asks for
   ("player-facing totals"); it is worth one look before the tasks are cut.
