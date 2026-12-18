# Stage 05 — Build report: saved-point-folders (match playlists)

Branch `claude/saved-point-folders-01d1bf`. Queue `.claude/tasks/claude-saved-point-folders-01d1bf.md`, log `.claude/tasks/claude-saved-point-folders-01d1bf.log.md`. Written 2026-12-16.

## Summary

28 tasks: 27 `done`, 1 `later` (T14, layout hold), 0 `blocked`. The 04_tasks output lists T1–T27; T28 was added to the queue during the build (commit `6588cbfac`, Cj's call) to unblock T12.

The contract's trigger is "every feature task is `done` or `blocked`". T14 is neither: it is `later`, a status stage 04 chose on purpose so that no unattended run changes the Video list's layout. Nothing in the queue is `todo`, `next` or `doing`, so the runner has nothing left to run. This report is written with T14 still open and named below; it is the one deviation from the contract's wording.

## Task statuses

| Task | Title | Status | Commit |
|---|---|---|---|
| T1 | Write the playlist tables migration | done (applied to prod) | `5db9f74d9`, applied `0c4459af6` |
| T2 | Write the playlists RLS spec | done | `e60feae5a` |
| T3 | Add the playlists data layer | done | `318d727b7` |
| T4 | Load playlists with the match | done | `b2622b86a` |
| T5 | Carry the open playlist in `?pl=` | done | `d1eb7f556` |
| T6 | Add playlist rows under Video in the rail | done (after one block) | `d174eb473` |
| T7 | Show an open playlist in the Video tab | done (after one block) | `be0a4bba5` |
| T8 | Remove tags from the point card | done | `e98f39174` |
| T9 | Add a point to a playlist from the card | done | `555d489d7` |
| T10 | Add many points from a filter | done | `79a86835b` |
| T11 | Rebuild the This point card | done | `ef1f87cea` |
| T12 | Fullscreen: playlist opening and point note | done (after one block) | `494fc8efa` |
| T13 | Fullscreen: note placement and Show notes switch | done | `a78ce9da3` |
| T14 | Show a note glyph on list rows | **later** (layout hold) | — |
| T15 | Keep playlists through publish and rederive | done | `be2788cea` |
| T16 | Write the link and team columns migration | done (applied to prod) | `06dce8705`, applied `7985f4976` |
| T17 | Share popover: choose what a link shows | done | `8a4b5ae76` |
| T18 | Return playlists and staff notes on the public link | done | `d7f47e7e4` |
| T19 | Open playlists on the public page | done | `31e47bf39` |
| T20 | Settings: players see Statistics and Visualizations | done | `661d97322` |
| T21 | Apply the team setting for players | done | `222617ff8` |
| T22 | Write the per-match settings migration | done (applied to prod) | `d489d0867`, applied `6f01f547d` |
| T23 | Leave held matches out of Ask for players | done (applied to prod on Cj's yes) | `fcac9ba9a`, applied `accf8f233` |
| T24 | Per-match override in the rail | done | `8207dc3d5` |
| T25 | Hold a match from Share | done | `c5bd5d9c9` |
| T26 | List the hold's loaders; apply to match page and Matches list | done | `2cc054e7c` |
| T27 | Settings: which matches players can open | done | `dcd2e73ad` |
| T28 | Return note authors' team roles (added mid-build) | done (applied to prod) | `683c17b70`, applied `9916050e3` |

Every `done` task passed the mechanical gate (lint, typecheck, full suite) and a `task-completion-reviewer` verdict of `pass`.

## Blocks during the build (all resolved)

None is blocked now. Three tasks blocked once and were re-run after a fix; their stashes were applied and dropped.

- **T6**, `64968c93f`: the design-drift spec refused `text-[12.5px]`. Cj chose 13px, the rail row size in `reference/chrome.md`.
- **T7**, `a8c22bebb`: the point-list harness failed because `point-list.tsx` imported a component from `film-empty-state.tsx`, which loads heavy modules. The component moved to `film-playlist-empty.tsx`; two spec type errors were fixed.
- **T12**, `f1372097c`: the review failed "latest staff note" because staff was guessed from playlist creators. T28 added `point_note_author_roles`; T12 re-ran on it.

## Still open

- **T14** (`later`): a note glyph on Video list rows. No board draws it; it waits for Cj to approve a before and after, then a hand change to `todo`.
- **38 loaders not yet applied**: `references/held-match-loaders.md` lists 40 loaders that show or total a player's matches; T26 applied the hold and scope to 2 (match page, Matches list). The other 38 (team home, roster totals, profile, opponents, KPI baseline, Ask scope `own`, MCP, search, wizard lookups, schedule, share pages, `/api/team-insight`) need tasks through `/task-add`. Until then a held match can still show to players on those surfaces.
- **Not seen in a browser or against prod**: no eyes-on yet. The match page and Matches list embed `match_player_settings` and `programs.players_match_scope` on the signed-in read; both foreign keys exist and are unique, but the queries have only run against offline stubs. `/pr-check` Stage 3b, as a coach and as a player on ZZ Test Program, is the first real check.
- **Guardrail reviews not yet run**: `rls-boundary-reviewer` (T23's Ask functions, applied to prod) and `pipeline-guardrails-reviewer` run once at `/pr-check` Stage 3.
- **Decisions waiting on Cj** (from the run log): whether the uploader counts as "own" under scope `own`; the two-rung Share popover's wording; whether non-members are gated from Statistics and Visualizations; the "That link isn't valid" wording; board 5's "Held from players" rail card; the Settings › Teams skeleton missing the new Policies rows.

## Migrations applied to production

All through the Supabase connector, each read before applying.

- `match_playlists` (T1)
- `point_note_author_roles` (T28)
- `playlist_link_and_team_setting` (T16)
- `match_player_settings` (T22)
- `ask_held_matches` (T23, on Cj's yes)

## Commit range

`5db9f74d9..dcd2e73ad` (36 commits, oldest first):

```
5db9f74d9 T1: Write the playlist tables migration
0c4459af6 T1: record migration applied
e60feae5a T2: Write the playlists RLS spec
318d727b7 T3: Add the playlists data layer
b2622b86a T4: Load playlists with the match
d1eb7f556 T5: Carry the open playlist in ?pl=
64968c93f T6: blocked
a8c22bebb T7: blocked
d174eb473 T6: Add playlist rows under Video in the rail
be0a4bba5 T7: Show an open playlist in the Video tab
e98f39174 T8: Remove tags from the point card
555d489d7 T9: Add a point to a playlist from the card
79a86835b T10: Add many points from a filter
ef1f87cea T11: Rebuild the This point card
f1372097c T12: blocked
be2788cea T15: Keep playlists through publish and rederive
6588cbfac task: add T28 Return note authors' team roles
683c17b70 T28: Return note authors' team roles
9916050e3 T28: record migration applied
494fc8efa T12: Fullscreen: playlist opening and point note
a78ce9da3 T13: Fullscreen: note placement and Show notes switch
06dce8705 T16: Write the link and team columns migration
7985f4976 T16: record migration applied
8a4b5ae76 T17: Share popover: choose what a link shows
d7f47e7e4 T18: Return playlists and staff notes on the public link
31e47bf39 T19: Open playlists on the public page
661d97322 T20: Settings: players see Statistics and Visualizations
222617ff8 T21: Apply the team setting for players
d489d0867 T22: Write the per-match settings migration
6f01f547d T22: record migration applied
fcac9ba9a T23: Leave held matches out of Ask for players
8207dc3d5 T24: Per-match override in the rail
c5bd5d9c9 T25: Hold a match from Share
accf8f233 T23: record migration applied
2cc054e7c T26: List the hold's loaders and apply it to the match page and Matches list
dcd2e73ad T27: Settings: which matches players can open
```

## Also consulted

- `git log` of this branch, for the commit range.
