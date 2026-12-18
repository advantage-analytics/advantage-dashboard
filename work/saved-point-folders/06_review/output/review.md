# Stage 06 — Review: saved-point-folders (match playlists)

Sign-off: approved (Cj, 2026-12-18)

Written 2026-12-18. The feature merged into `splitstep-integration` as PR #1007 (merge commit `84962b69f`) before this stage ran, so this report records gates that already happened; it reruns none.

## What was reviewed

- **Build range:** `5db9f74d9..dcd2e73ad` (stage 05's report), plus 21 commits after it on the branch (`f9da67b0e..2575342e0`): playlist opening and fullscreen work, the hold from players moved into the database, the "own matches" setting added and then removed, the video job routes, a rebuild that keeps playlists, and a merge of `splitstep-integration` with its fixes.
- **The gate:** `/pr-check`, started by Cj each time. It ran five times on this branch. The two latest receipts are both `ready`:
  - `de8e440`, range `e1fb9e1…HEAD`. It ran lint, tsc, the full suite (12,632 passed), simplify, code-review, both guardrail reviewers, eyes-on, speed and EXPLAIN. Its own two edits were committed as `53b8e297a`.
  - `9662f5d`, range `efb7eee…HEAD`, after the merge. Same stages: 12,793 passed, with one lightbox timing failure outside this feature that passed three reruns alone. Its four fixes were committed as `2575342e0`.
  - Earlier receipts in the same session recorded `not-ready`. Their findings are below.
- **CI on PR #1007** at `2575342e0`: `verify` passed (lint, typecheck, format, full suite) and `base-guard` passed.

## Success criteria (from the brief)

The brief describes multi-match folders for one player. The design (stage 02, Cj 2026-12-05 to 12-15) replaced that with single-match playlists under Video, so three criteria were changed on purpose rather than missed.

1. **A coach on a phone makes a named folder for one player and sends it in under two minutes.** Not checked, and changed. Playlists are built in the match's Video tab on a laptop. "Sending" is the playlist's eye for players in the workspace, or a share link that opens on the playlist (T17, T19). Nobody timed this, and the dashboard is not built for phones.
2. **The player, signed in, finds the folder without a hand-sent URL and plays it start to finish.** Met in the redesigned form, but not seen on screen. A playlist with its eye on shows under Video in the match rail for the team's players and plays in the Video tab. Eyes-on could not open it: the verifier account has no match with video, and no player account.
3. **A folder holds points from more than one match and plays them in the coach's order.** Not met, by decision. A playlist is one match's points, played in match order (Cj, design 2026-12-14).
4. **Only builders and the subject can read a folder or learn it exists; an RLS spec covers a teammate, an opponent with a claimed profile and a signed-out caller.** Met for the playlist model, where readers are staff, plus players when the eye is on.
   - `tests/match-playlists-rls.spec.ts` (T2) has 8 cases: staff, a player with the playlist hidden, a player with it visible, another program's member, an opponent with a claimed profile, a personal owner and signed-out.
   - It is a live-database spec and skips against production, so it has not run against prod.
   - The PGlite tests (`match-playlists`, `match-player-settings`, `playlist-link-and-team-setting`) passed in every gate run.
5. **Bookmarks, notes, tags and "Saved only" behave as before.** Partly, by decision.
   - Tags were removed from the point card (T8, Cj's call: playlists replace them).
   - Bookmarks, notes and "Saved only" are unchanged.
   - A statistics rebuild still deletes point notes and bookmarks. That was true before this feature; playlists now survive it (`de8e4405a`).

## Findings and resolutions

Most severe first, across the `/pr-check` runs and their reviewers.

- **The hold from players was enforced on screen only.**
  - Found by the RLS reviewer; Cj chose to move it into the database.
  - Fixed: `kept_from_me_ids()` now applies in the matches policy, `visible_match_ids()`, `can_read_match()`, Ask, `pooled_results()`, insights (edge functions read as the caller), share links, and the job routes for submit, upload-url, rebuild, resubmit and cancel.
  - Migrations: `20261217120000` to `20261217160100`, applied live on Cj's yes.
- **The "own matches only" setting.** Added to the read rule, then removed at Cj's request (`b4405ac23`, `20261217160000_remove_match_scope.sql`). Team matches stay in the team workspace for good.
- **A held match could still have a public link, and player-made links kept their own view choices.** Fixed in `0a6ef17e0` and `d2fdd2297`.
- **A rebuild by a player who uploaded a team match deleted staff playlists and told the player the count.** Cj chose re-linking. Items now move to the nearest new point by video time, and the count was removed (`de8e4405a`). If the read before the rebuild fails, the rebuild is refused and the match is kept (`53b8e297a`).
- **Uploaders could read a held match's vendor results file.** Fixed by the separate storage session (PR #1005, live). The bucket was also made private (PR #1004).
- **Merge issues after `splitstep-integration`'s phone share page,** all fixed in `2575342e0`:
  - the fullscreen note's fade took clicks meant for the film;
  - a phone mounted two video players;
  - the phone page said a statistics-off link had no summary;
  - the Statistics toggle built its link on the wrong host.
- **Smaller fixes:** the Ask "own" scope, a race in writing settings (now merged inside the database), the role fallback, stale comments, and the simplify cleanups (`3028ab207`).
- **Speed:** every run passed.
  - Match pages: +1 and +4 database requests.
  - Public share page: 15 against 13.
  - No click re-renders the page on the server.
  - The new playlist read before a rebuild takes about 6 ms on the largest match.

## Consciously left

- **T14, a note glyph on Video list rows:** still `later`, waiting for Cj's yes on a before and after.
- **Notes and bookmarks are lost on a rebuild.** This existed before the feature; it could re-link them the same way as playlists.
- **The phone share page** does not show staff notes or open on a playlist; only the desktop page does.
- **A live link with nothing left to show** still prints the match's names and date above "That link isn't valid".
- **A failed re-link only logs.** If putting playlist items back fails after a rebuild, the playlists come back empty with nothing shown to the user. Rare.
- **Eyes-on coverage.** The verifier account has no match with video and no player sign-in. The playlist rows, the film room, fullscreen, the phone page and the player's view were never seen on screen by the gate.
- **Loaders with no hold of their own.** Stage 05 listed 38 more loaders without the hold. The hold now lives in the database read rules, which most of them go through. Ones that read with the service role were not swept one by one.
- **Decisions from stage 05's list never made explicitly:**
  - whether non-members are gated from Statistics and Visualizations (RLS reviewer: a product call);
  - board 5's "Held from players" rail card;
  - the Settings › Teams skeleton for the new Policies rows.
- **Optional storage hardening:** refusing a second file for the same match at the storage level as well.

## Also consulted

- `.claude/hooks/pr-check-receipt.sh show`: the receipts quoted above.
- `tests/match-playlists-rls.spec.ts` and `tests/database/`: to confirm what the RLS checks cover.
- `git log 08ae77551..2575342e0`: the commits after stage 05's range.
- `gh pr checks 1007`: the CI result.
