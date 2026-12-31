# UI revamp guardrails — what the Advantage Intelligence pipeline needs from the UI

**Status:** current as of 2026-08-15, branch `splitstep-integration` @ `60204fd`
**Read alongside:** [`video-pipeline-overview.md`](video-pipeline-overview.md) (how the pipeline works), [`ux-overhaul-brief.md`](ux-overhaul-brief.md) (what to build — but see §6, parts of it are stale)

The video pipeline works end to end and has carried one real full-length match.
This document exists so a UI rewrite does not silently break it. It is written
for an agent or developer who did not build the integration.

The short version: **the UI owns everything the player sees. It does not own the
five inputs the vendor needs, the status vocabulary, or the deletion path.**
Redesign freely around those.

---

## 1. What is done — do not re-litigate

Verified against a real job (86 min, vendor job `778912d7`, our job
`2a11168d`), not a test harness:

|                                  | Evidence                                                                    |
| -------------------------------- | --------------------------------------------------------------------------- |
| Chunked upload → Azure           | 1.54 GB committed                                                           |
| Auto-submit on upload completion | vendor accepted, `external_job_id` recorded                                 |
| `VideoUrl` SAS                   | vendor fetched it                                                           |
| Webhook receipt + HMAC           | 2 deliveries, both `signature_verified: true`                               |
| Signature enforcement            | fail-closed once the secret is set (`webhook-auth.ts`), suite green         |
| Results JSON                     | 645 KB → `match-results` bucket                                             |
| Trimmed video capture            | 1.43 GB copied into our container, `copyStatus: success`                    |
| Source reclaim                   | 1.54 GB deleted, vendor's SAS neutralised (policy since retired, see below) |
| Quota                            | reserved to the second; refund on failure tested                            |

Turnaround was 75 minutes for an 86-minute video. Their results SAS expires
after ~7 days.

**What the trimmed video actually is** (watched 2026-08-16, after the table
above was written): the `StartTime`/`EndTime` window from our own job request,
re-encoded. Not dead time removed, no annotations, no overlays. Submitted window
5181.207s, returned video 5181.268s. Anything in the UI that offers this file to
a player should call it the match video, never a highlight or condensed cut —
for a player who trimmed nothing it is their upload at a lower bitrate.

**Superseded, September 2026:** the vendor copy also arrived with **no audio
track**. It is no longer downloaded, and the source is no longer deleted. The
browser now cuts the selected window out of the athlete's own file before upload
(a remux — `src/lib/video/trim.ts`), the job is sent as `StartTime 0 / EndTime =
cut length`, and that file is what the film room plays
(`src/lib/data/match-video-choice.ts`). It is still the match video, never a
highlight. The cut is **not** written faststart — its `moov` follows the `mdat`,
because Mediabunny's `'reserve'` mode needs a per-track packet count that a copy-only
`Conversion` cannot supply and `'in-memory'` would hold the whole cut in memory (see the
comment on `fastStart` in `src/lib/video/trim.worker.ts`), so every trimmed file on Azure
keeps its metadata at the tail; an untrimmed original keeps whatever layout the camera
wrote.

**One re-encode, October 2026.** The cut is copy-only for a file that is already
1080p-or-less H.264. Anything else — in practice a phone's 4K or HEVC recording — has its
video re-encoded to 1080p H.264 in the same worker before upload, at its own frame rate and
timestamps, even when the window is the whole clip (`decideTrim` → `transcode` in
`src/lib/video/trim-plan.ts`; the rule is `normaliseReason()` in
`src/lib/match-video/playback-format.ts`). The uploader's browser decodes such a file, so
every local check passes; a viewer's often cannot, and the first 4K HEVC match (Rhodri v
Bao, 2026-10-08) raised a media error in the label console and ran the vendor's GPU out of
memory. It is still one file — stored, sent to the vendor and played — so no clock moves.
**Never scale below 1080p** (the vendor's floor) and never change the frame rate here.
**Over the upload limit (October 2026, reviewed).** A file over `MAX_VIDEO_SIZE_BYTES` is
no longer refused at pick time when the browser can re-encode: `decideTrim` cuts the window
copy-only when that alone fits, and otherwise takes the same re-encode at a bitrate that
fits the limit — same start, resolution and frame rate, so no clock moves. It never uploads
an oversize original: `prepareVideoForUpload` throws `OversizeVideoError` instead, before any
upload URL or budget is spent. A
browser that cannot convert uploads the original, as with every other skip, and the wizard
says so at pick time (`conversionNotice` in `splitstep-validator.ts`).
`scripts/scan-video-codecs.ts` lists stored videos that predate this.

---

## 2. Never touch

**The SwingVision path.** `swingvision-parser.ts`, `swingvision-validator.ts`,
the `process-match` Edge Function, and every existing row. Every video code path
is additive; nothing about the file-import flow was changed and nothing should
be. Doubles teams and existing users depend on it.

**`calculate_match_stats`.** If you believe it must change, stop and ask.

**Existing match data.** No backfills, no mutations.

> **One reviewed exception, added 2026-08-22: `merge_program_players`.**
>
> The roster's duplicate-repair tool re-points `matches.player1_id` /
> `player2_id` from an absorbed profile to the one that survives. It was
> weighed against this rule and allowed, because it is the opposite of what the
> rule is aimed at — a silent bulk rewrite during a redesign. It is: a single
> explicit action by program staff, requiring both rows to already carry the
> same name AND the operator to type that name; scoped to one program's rows
> carrying one id; touching **only** the attribution columns — never `score`,
> `format`, `program_id` or `event_entry_id`, and nothing under `match_stats`,
> `points` or `shots`; and audit-logged to `program_audit_log` with every match
> id it moved, so a mistake can be reversed by hand.
>
> Nothing else in the coach-managed-profile feature writes to an existing match.
> Claiming a profile deliberately does not: the profile id stays in
> `player1_id`, and `my_player_ids()` in the read predicate is what lets the
> claimant see their own history. That is the whole reason the claim was built
> as a binding rather than a re-attribution.
>
> `calculate_match_stats` is untouched and does not re-run — every player-level
> aggregate is computed at read time, and `match_stats` is keyed on
> `match_id` + `is_player1`, never on a player id.

> **A second reviewed exception, added 2026-09-01: `release_my_account_from_programs`.**
>
> Account deletion re-points `matches.player1_id` / `player2_id` from the
> departing login id to that person's roster profile id, on one program's
> rows, and clears `created_by` on the same rows. Weighed against this rule
> on the merge exception's terms and allowed for the same reason: it is the
> opposite of a silent bulk rewrite. It is a single explicit action by the
> data subject; scoped to their own rows in programs they belong to;
> touching **only** the attribution and uploader columns — never `score`,
> `format`, `program_id` or `event_entry_id`, and nothing under
> `match_stats`, `points` or `shots`; and audit-logged to `program_audit_log`
> as `member.account_deleted` with the counts. Without it a self-uploaded
> team match would detach from the coach-managed profile the moment the
> login that filed it disappears. Design:
> `docs/superpowers/specs/2026-09-01-account-deletion-team-retention-design.md`.

> **A third reviewed exception, added 2026-09-13: `attach_match_to_event_line`.**
>
> The Edit Match dialog's "Add to an event" files an existing one-off team
> match under a scheduled line. It writes `event_entry_id` — which
> `matches_block_client_regraft` otherwise refuses to move on UPDATE — plus
> the facts the line owns (`tournament_name`, `round`, `date`, `match_type`,
> `court_type`). Allowed on the same terms as the two above: a single explicit
> action by the match's own uploader, who must also run that program's
> schedule; scoped to one match and one line in the same program; only from
> no line to a line (never between lines, never off one); **never** `score`,
> `format`, `player1_id` or `program_id`, and nothing under `match_stats`,
> `points` or `shots`; and audit-logged to `program_audit_log` as
> `match.attached`. The trigger accepts the transition only inside that
> function (a transaction-local marker), so its checks — singles line, not
> forfeited, no other match on the line or round — and the audit row cannot
> be skipped by a bare client UPDATE. `guard_schedule_result` still refuses a
> line with a saved outcome. Migration:
> `supabase/migrations/20260913120000_attach_match_to_event_line.sql`.

> **A fourth reviewed exception, added 2026-09-29: the event-delete detach in
> `guard_event_delete`.**
>
> Deleting a schedule event that holds matches leaves those matches as
> unassigned program matches (decision 2026-09-22, PR #255). The detach was
> meant to ride on `matches_event_entry_id_fkey ON DELETE SET NULL`, but that
> referential UPDATE fires `matches_block_client_regraft`, which refused every
> entry → NULL move for a signed-in user, so no event with a match could be
> deleted from the app. The BEFORE DELETE trigger on `program_events` now
> performs the detach itself, and the regraft trigger accepts the move only
> while a transaction-local marker names the event the entry belongs to.
> Allowed on the attach exception's terms: a single explicit action by an
> owner or coach who runs that program's schedule (`delete_schedule_event`);
> scoped to the matches on the lines of the one event being deleted; only
> from a line to no line; touching **only** `event_entry_id`,
> `tournament_name` and `round` (`date`, `match_type` and `court_type` stay —
> they hold without a line; a round only means something inside the line
> that gave it) — **never** `score`, `format`, `player1_id` or
> `program_id`, and nothing under `match_stats`, `points` or `shots`; and
> audit-logged to `program_audit_log` as `event.deleted` with
> `detached_matches`, counted before the detach. A bare client UPDATE that
> nulls `event_entry_id` is refused exactly as before. Migrations:
> `supabase/migrations/20260929210705_event_delete_detaches_under_client.sql`,
> then `round` added to the detach in `20260929213016_detach_clears_round.sql`.
>
> The same exception covers `detach_match_from_event_line`, added the same
> day: the single-match inverse of `attach_match_to_event_line`, from the
> Edit Match dialog. It is allowed on the attach exception's terms exactly —
> a single explicit action by the match's own uploader, who must also run
> that program's schedule; scoped to one match; only from a line to no line;
> touching **only** `event_entry_id`, `tournament_name` and `round` (`date`,
> `match_type` and `court_type` stay — they describe the match, not the
> line) — **never** `score`, `format`, `player1_id` or `program_id`, and
> nothing under `match_stats`, `points` or `shots`; and audit-logged to
> `program_audit_log` as `match.detached` with the match, entry and event
> ids. The regraft trigger accepts the move only while a second
> transaction-local marker names that one match, so a bare client UPDATE
> stays refused; a saved outcome on the line does not block the detach and
> is left untouched. Migrations:
> `supabase/migrations/20260929210741_detach_match_from_event_line.sql`,
> then `round` added to the detach in `20260929213016_detach_clears_round.sql`.

> **A fifth reviewed exception, added 2026-09-29: `set_match_round_on_line`.**
>
> The Edit Match dialog's "Edit round" changes the round of a match that is
> already on a tournament line — the one column the attach set on the way on
> and the detaches cleared on the way off, with no path in between except
> detach-and-re-attach (two audit rows, and `date`, `match_type` and
> `court_type` re-derived from the event). Allowed on the attach exception's
> terms exactly: a single explicit action by the match's own uploader, who
> must also run that program's schedule; scoped to one match; tournament
> lines only (a dual line's round is its slot, and the line decides it); the
> match stays on its line; touching **only** `round` — **never**
> `event_entry_id`, `tournament_name`, `date`, `match_type`, `court_type`,
> `score`, `format`, `player1_id` or `program_id`, and nothing under
> `match_stats`, `points` or `shots`; and audit-logged to `program_audit_log`
> as `match.round_changed` with the match, entry and event ids and the
> `from`/`to` rounds. The function refuses a blank round and a round another
> match on the entry already holds; `guard_schedule_result` still refuses one
> with a saved outcome. The regraft trigger now also fires on `round`, and
> accepts a round change on a linked match only while a third
> transaction-local marker names that one match — so a bare client UPDATE of
> `round` on a linked match is refused, while a round change on an unlinked
> match (the Details form) passes as before. Migration:
> `supabase/migrations/20260929215610_set_match_round_on_line.sql`.

> **A sixth reviewed exception, added 2026-10-12: `set_opponent_team`.**
>
> The opponent profile's "Edit team" (the team Opponents drawer's "Plays for"
> until 2026-11-29) names the program an opponent plays for on matches that were saved before the wizard asked — and, since
> 2026-10-26, **changes** a team already set and marks an opponent
> **unattached** (no school or club, said on purpose). Allowed because it is
> metadata about the OTHER side and touches no fact a statistic is computed
> from: a single explicit action by the program's owner, a coach or staff (the
> raw role, not the schedule policy — this is not a schedule setting); scoped
> to matches of that one program, every id re-verified against `program_id`
> under a row lock, at most 200 per call, all or nothing; touching **only**
> `opponent_program_id`, `opponent_school` and `opponent_unattached` — exactly
> one of the three is set, the others cleared — and **never** `player1_id`,
> `player2_id`, `player2_name`, `score`, `format`, `program_id`,
> `event_entry_id`, or anything under `match_stats`, `points` or `shots`.
>
> Every call writes one `program_audit_log` row,
> `match.opponent_team_changed`, whose `details` hold the match ids, the new
> answer (`to`) and **each match's previous answer** (`from`, read under the
> lock) — so a wrong pick, the women's program for the men's, can be put back
> by hand. This closes the gap the first version left open. The four-argument
> function is a call into the five-argument one, so both are audited in one
> place.
>
> A player keeps the plain client UPDATE under the creator-only policy, on the
> same three columns, for matches they recorded — unaudited, as the wizard
> and the Edit Match dialog are on their own match. The profile offers a
> player **Edit team** over a set team only when they recorded every match against the opponent
> (`teamAction`), because the loader shows the newest match's team and a
> partial rewrite could change nothing anyone sees. A trigger clears
> `opponent_unattached` whenever a program or school is set, and a CHECK keeps
> the three exclusive, so no other writer of the two older columns needs to
> know the third exists. Migrations:
> `supabase/migrations/20261012003309_matches_opponent_program.sql` (the
> columns), `20261012071550_set_opponent_team.sql` and
> `20261012080828_set_opponent_team_lock_fix.sql` (the function; the first
> version's lock-on-aggregate statement failed every call and was replaced),
> `20261026180116_opponent_unattached.sql` (the third column, its trigger and
> CHECK, the five-argument function) and
> `20261026184149_set_opponent_team_audit.sql` (the audit row).
>
> **A second writer of the same two columns, added 2026-10-13: the admin
> console's upload wizard.** It is _not_ the action above and meets none of
> its preconditions: a platform administrator, not the program's staff; the
> service-role client, not `set_opponent_team`; one plain UPDATE with no row
> lock. What keeps it narrow is where it runs — in the two console submission
> services, after `checkAdmin` and after `admin_submit_match_video` /
> `admin_submit_match_file` have admitted the operation — and what it can
> reach: the match id the RPC itself returned, also matched on `program_id`,
> only while both columns are still null (so a replay of the operation never
> undoes a later edit), and never on an attachment to a recorded match, which
> both routes refuse. A named program is checked against `programs` before
> anything is created. Neither column is on the list the `preserve_admin_*`
> triggers hold. It writes **no** `program_audit_log` row, and the team is not
> part of the operation's stored request — the same open gap as above, now
> with a second door. The other admin-console entries in this file describe
> the RPCs and do not mention this follow-up write.
> `src/lib/admin/uploads/opponent-team.ts`.

> **A user-approved exception, added 2026-12-18: Clean match
> (`saveCleanMatch` / `undoCleanMatch`, `clean-save-actions.ts`).** An admin
> corrects an analysed match in the film room and each save writes the changed
> columns of its `points` and `shots` (on a match an earlier check edited,
> also the set and game scores and the set and match point marks of every
> point, counted again from the rows), then rebuilds the statistics
> (`recomputeStats`: `calculate_match_stats` and
> `backfill_returns_in_and_net_points`) when a counted fact moved. The AI
> summary, which rewrites `matches.insights`, follows as said below. It is a mutation of published match data, allowed
> because only someone who may check the match can start it, on that one match
> (since December 2026 its own player too, and each save goes by itself; see
> below), and fenced:
> a save refuses a verified match, one waiting on Advantage's review, an
> imported match and one an analyst labelled (an undo refuses a verified
> match, and any match whose points no longer carry a cleaning's flags); it
> backs the match up first (`label-backups/{matchId}/none/…`, the key kept on
> the job's `processing_jobs.label_backup_keys`, so a match with no job is
> refused); it writes through `save_match_check` (20261223120000, replaced by
> 20261226120000, which also answers the version it left), service
> role only, which refuses a match that changed since the save read it, writes
> `matches.format` when the scoring changed, or when Edit match states the
> scoring of a match that stores none (2026-12-26), and calls `write_match_rows`
> (20261218072419), which checks every row belongs to the match: all of it
> lands or none; and "Undo last check" restores the backup, with the notes and
> tags of a point the save had removed.
> **Since December 2026 it saves by itself** (the owner's decision), for a
> personal match's own player as well as an admin: a minute after the last
> edit, every five minutes if they go on, and at once when they stop or look
> away. The fences above hold for every save. A whole check shares one backup, so Undo
> takes back everything since it was opened, or since anyone else last saved; a point that is not finished is
> left as stored and the rest is saved; and a check that finds the match
> changed by anyone else stops rather than write over it. The summary is not
> asked for at each save: `matches.insights.outdated` marks it as behind
> (`check-summary.ts`), and Finish, Update summary on the report, an undo
> that needs it or a change of scoring in Edit match writes it, never from
> statistics that could not be rebuilt.
> It never writes `matches.score` and never marks a match verified. Besides that
> mark and `insights.written_at`, the only `matches` columns it writes itself are `cleaned_by`, `cleaned_by_name` and
> `cleaned_at` (20261218234747, client writes blocked by trigger) and, since
> 2026-12-21, `to_check` (20261221160000, the same trigger pattern): how much
> is left to check, recounted at each save and undo and by
> `deriveAndPublish` after a publish (best effort, capped, never a refusal).
> **A reviewed exception, approved by the owner on 2026-12-21: the `to_check`
> backfill.** `scripts/backfill-to-check.ts` counts what is left to check on
> video matches analysed before the column existed and stores it. One column,
> written only where it is still null (`.is("to_check", null)`), by the same
> count the save and the publish use (`countToCheck`); a dry run unless
> `--apply` is passed; nothing runs on deploy. Running it is the owner's call.
> Not a precedent for backfills.
> `fillToCheck` stores the same count, also only while it is null, when
> somebody who may check a match (`requireMatchChecker`) opens the report of
> one nobody has counted.
> **Widened on 2026-12-21, approved by the owner (Check, verify, flag
> rules):** the feature is now "Check match", and it is an admin's on any
> match OR the creator's on their own personal, non-scouting match
> (`requireMatchChecker`, `src/lib/services/labels/clean-guard.ts`); never a
> team match, where every match is verified by a person. The compare with
> the analyst's labels stays admin-only. A save and an undo also refuse a
> match whose completed job is marked `verify` (paid to be verified). The
> same day, `api/splitstep/jobs/handler.ts` and `upload-url/route.ts` began
> forcing `verify` on for a Player Verified account, whatever the body
> says. Checked or
> edited points carry `self_cleaned` / `self_edited`, which make
> `persistTranscript` refuse to replace them unless `allowOverwriteLabels` is
> passed (no caller does): the job completes and the new results are dropped,
> as for a hand-labelled match. A label publish is not fenced: it replaces
> the points and takes "Cleaned by…" off (`forgetCleaner`). The three migrations must be
> live before the code deploys: the match detail loader selects `cleaned_at`.

> **A reviewed exception, added 2026-11-10: the `shots.match_id` backfill.**
> Approved by the owner on 2026-11-10 and applied live as
> `supabase/migrations/20261110191701_shots_match_id_rls.sql`. It added a new
> column, `shots.match_id`, and filled it for every existing shot from its
> point's `points.match_id` in one `UPDATE`, with the table's user triggers
> off for that statement only (so it bumped no points version and rebuilt no
> Ask facts). Allowed because it writes **only** the new column, a copy of a
> value the row already implied through `point_id`: no column a statistic,
> a score, a seat or a mark is read from changed, and no `points`, `matches`
> or `match_stats` row was written. The Verified lock's trigger
> (`zz_shots_guard_verified_match`) was among those switched off, which is
> safe for the same reason. From then on a `BEFORE` trigger
> (`shots_set_match_id`) sets the column from the point on every insert and
> on any update naming `point_id` or `match_id`, ignoring what a writer sends,
> and `points_carry_match_id_to_shots` moves a point's shots with it; neither
> function is executable by `authenticated` or `anon`. That second trigger is
> an ongoing write to existing `shots` rows, but only of `match_id` and only
> when a point itself changes match; unlike the backfill it runs with the
> table's triggers on (points version, Ask facts, the Verified lock). The
> migration also made the column NOT NULL, added the index
> `shots_match_point_shot_idx (match_id, point_id, shot_number, id)` that the
> match's shots read uses, and granted `authenticated` SELECT on the column. The shots `SELECT`
> policy now reads `match_id IN (visible_match_ids())`, the set the points and
> match_stats policies already use; `visible_match_ids()`'s program route
> became a `program_members` semi-join with the same rule (any membership row;
> `role` is NOT NULL). Verified on 2026-11-10 in a rolled-back dry run and
> again live: the same shots visible to the same coach before and after
> (16,734, 1,124 on the test match), and every row's `match_id` equal to its
> point's. Anything else that writes existing `shots` rows still needs its
> own entry here.

> **A reviewed exception, added 2026-10-28: the Verified lock on the
> rebuild paths.** `jobs/[jobId]/rederive` (its `handler.ts` takes a required
> `matchVerified` dependency) and `jobs/[jobId]/resubmit` refuse a match
> Verified by Advantage with a 409, before anything is claimed or sent. Both
> write on the service role, which the database guard
> (`20261028050138_verified_player_lock`) lets through, so the routes are the
> lock (decision D1, `docs/plans/advantage-review.md`). The safe direction
> only: nothing in `derivation/` or `derive-and-publish.ts` changed.

> **A user-approved exception, added 2026-10-30: `calculate_match_stats` counts
> forced errors, and the SwingVision matches were recomputed once.**
>
> The forced/unforced split (`src/lib/data/error-split.ts`). Migration
> `20261029222042_forced_errors_judged` changed two expressions: `forced_errors`,
> which the function wrote as a literal NULL, is counted when
> `source_provider = 'swing-vision'` or `matches.errors_judged_at` is set. The
> rest of the function's body was compared against the live `pg_get_functiondef`
> before applying, and nothing else in it, `unforced_errors` included, changed.
> The marker is written by the label publish (`setErrorsJudged`, apply-session.ts)
> before the function runs, including from `scripts/label-apply.ts`, which never
> verifies. `20261030062341_verify_match_errors_judged` runs the function again
> when Mark complete verifies a judged match, which gives the same answer.
>
> **The backfill.** The same migration re-ran the function once over every
> `swing-vision` match (44, 88 `match_stats` rows). 28 of those rows, on 14
> matches, already held a non-null `forced_errors` from an older writer, and those
> values were overwritten. The function does not write the return or net-point
> columns, which `backfill_returns_in_and_net_points` owns, so those kept their
> values. Afterwards `forced_errors` summed to 261, the count of Forced Error
> points, with no NULLs left on those rows and none set on any other match. Every
> other column it does write was recomputed too, and no before-and-after diff was
> taken, so a stale value on those rows would have moved silently. No `points`,
> `shots` or `matches` row was written.
>
> **The approval.** The owner approved the migration in session, knowing it
> changed the function and recomputed the SwingVision matches, but this rule was
> not quoted to them at the time. It was raised with them afterwards, by
> `/pr-check` on 2026-10-30. Not a precedent for backfills.

> **A user-approved exception, added 2026-11-01: net points count a player who
> came forward, and every match's net figures were recomputed once.**
>
> Migration `20261101021214_net_points_came_forward` adds
> `public.net_attempt_shot`, the SQL twin of `cameToNet` (`match-filters/model.ts`),
> and changes only the two `net_points_*` subqueries of
> `backfill_returns_in_and_net_points`. The Statistics card and its Video cut count
> from the points with `cameToNet` and no longer read these columns; Ask and new AI
> summaries read the columns, which the twin keeps equal to it.
> `calculate_match_stats` did not change.
>
> **The backfill.** One `UPDATE` wrote `net_points_appearances` and `net_points_won`
> on the rows whose figures moved, SwingVision included: 117 of 178 `match_stats`
> rows on 67 of 89 matches, attempts 1,109 to 1,480 and won 643 to 836. It did not
> re-run the function, which would have un-suppressed the return columns on video
> matches. A checksum of every other `match_stats` column except `updated_at` was
> identical before and after, and a checksum of the new figures matched
> `cameToNet` through the real point loader on all 178 rows. No `points`, `shots`
> or `matches` row was written. Only totals were kept from before, so the old
> values are recomputable from the old rule rather than stored. Stored AI summaries
> were not regenerated.
>
> **The approval.** The owner approved the change and the dry-run table in session,
> but this section's "no backfills" rule was not read or quoted to them until after
> it was applied. Not a precedent for backfills.

> **A user-approved exception, added 2026-11-26: `calculate_match_stats` does not
> count a let serve.**
>
> A hand-labelled publish (`labels/apply.ts`) writes each let serve as a `shots`
> row at `shot_number` 0 with `result = 'Let'` and no zone, so the report can show
> it. Migration `20261126110611_let_serves_count_as_nothing` adds
> `AND s.result IS DISTINCT FROM 'Let'` to the four serve counts that carry no
> result filter (`first_serves` and `second_serves`, each player) and nothing
> else: the `= 'In'` counts and the zone counts already leave a let out. The
> same migration drops let rows from `ask.shots`'s `placed` CTE. Both are
> patched from the live definitions, assert exactly how many places they change
> (4 and 1), and were dry-run against production in a rolled-back transaction.
> No row carried `result = 'Let'` when it was applied; no SwingVision or vendor
> writer emits that value. **No backfill**: the function was not re-run, and
> nothing changes until a labelled match is published again.
>
> **The approval.** The owner approved the plan in session ("yes build then
> /pr-check"), which named the statistics function and the Ask view as the two
> database changes. This section's "stop and ask" rule was quoted to them by
> `/pr-check` on 2026-11-26, after the approval.

> **A user-approved exception, added 2026-11-26: `calculate_match_stats` does not
> count a replayed let point.**
>
> A hand-labelled publish (`labels/apply.ts`) writes each label point marked
> `let_replayed` as a whole `points` row, strokes and all, flagged `let_replayed`
> with `result_type = 'Let'`, no pressure flag, a null `rally_length` and the
> server as a placeholder `won_by_player1` — so the Video tab can show it.
> Migration `20261128032804_let_points_count_as_nothing` makes every read of
> `public.points` in `calculate_match_stats` (96, plus 6 `public.points.<col>`
> references) read `points` without that flag, and nothing else: shots are only
> reached through a point, so a let point's strokes go with it. The same
> migration filters the flag in `key_moments`, `backfill_returns_in_and_net_points`,
> `rebuild_ask_point_facts`, `ask.points` and `ask.shots`, and seeds a let point
> into a self-review session as a `let_replayed` label rather than a point. All
> are patched from the live definitions and assert their hit counts. No row
> carried the flag when it was applied; no SwingVision or vendor writer emits it.
> **No backfill**: nothing changes until a labelled match is published again.
>
> **The approval.** The owner approved the change and a rolled-back production
> dry run in session on 2026-11-26 ("Approve, dry-run first"), after this
> section's "stop and ask" rule was quoted to them. The dry run, through the
> claude.ai Supabase connector on 2026-11-27, flagged one point of match
> 1e7f4043 as a let under the patched SQL and got the same `match_stats` and
> `key_moments` fingerprints as today's functions with that point deleted;
> both runs rolled back. Applied then, as version `20261128032804`.

> **A one-off data repair, 2026-09-26: two `matches.result` captions.**
>
> Not a code path — a single hand-run `UPDATE`, approved by the owner in
> session, recorded here so the rule's history stays complete. `matches.result`
> is the caption over the score, not an outcome (`patch-match.ts` explains
> why). An earlier version of the score-edit endpoint overwrote it with `win`,
> and two SwingVision rows (`5b882f87-…`, `e4b2e025-…`) still carried that word,
> which the matches gallery printed as "WIN" above the score. Their `result`
> was reset to `player1_name || ' Wins'` — "Scott Watson Wins", the caption
> SwingVision itself writes — guarded on `result = 'win'` and
> `score.winner = 'player1'`, which both rows had. **Only** `result` changed;
> never `score`, attribution, `program_id`, or anything under `match_stats`,
> `points` or `shots`. Blank captions (`""`) were fixed in the read path
> instead, not by rewriting rows. This is not a precedent for backfills.

> **A reviewed exception, added 2026-09-26: guards on the frozen paths, from the
> final-pass codebase review** (`claude/code-review-tools-order-68b9e9`, tasks
> T9–T11, T13, T15, T18, T21 in its queue). Each is a refusal or a bookkeeping
> fix, never a change to what a file parses, attributes or computes:
>
> - `process-match` (and `generate-insights`, `generate-key-moments`) now verify
>   the caller — service role, or a user token whose `matches.created_by` is the
>   match — pin the bucket and object prefix, and refuse a second run for a match
>   that already has points. The body's `userId` is never read. Parsing,
>   `is_player1` (still keyed on the Settings "Host Team" cell) and every write
>   shape are as they were. Not yet deployed — a user step, all three together.
> - `swingvision-parser.ts` `transformToFormData` no longer swaps
>   `playerName`/`opponentName` on the blank-Guest fallback: host is always
>   player1, which is what `process-match` already assumed, so the name and the
>   statistics agree. The flag, its detection and every other parser path are
>   untouched; no existing row is touched.
> - `upload-url/route.ts` `recordBlobName` writes only the match's live job
>   (`status in pending|uploading|uploaded`); `submit-match-video.ts`'s terminal
>   `uploaded` write moved into `mark-job-uploaded.ts`, is checked and retried
>   once, and a failure marks the job failed instead of submitting into a 409.
>   `upload-url/handler.ts` and `video-url/types.ts` changed doc comments only.
> - `process-match`'s four writes — `points`, `shots`, `calculate_match_stats`,
>   `backfill_returns_in_and_net_points` — now run inside one Postgres function,
>   `import_match_rows` (T18), in one transaction under a per-match advisory
>   lock: a match has all of them or none, and a concurrent second run is
>   refused with the pre-check's 409 instead of doubling every statistic. Point
>   ids are assigned by the edge function (`crypto.randomUUID()`) before the
>   call rather than returned by the insert. Every row value, the `is_player1`
>   keying and `calculate_match_stats` itself are unchanged — the RPC calls it,
>   never edits it — and no existing row is touched. Migration
>   `supabase/migrations/20260927040947_import_match_rows.sql`, applied live
>   2026-09-26. The function is still not deployed — the user's step, and the
>   migration had to land first.
> - `process-match` also carries the admin console's claim flow (T21), which
>   the live function — v22, deployed 2026-09-19 from `codex/admin-uploads`, a
>   branch never merged here — had and this file did not, on top of T9's
>   guards and T18's RPC. Every call asks `admin_claim_match_file` whether the
>   match is a console attempt; the answer is null for every other match, so
>   the SwingVision upload path is unchanged — except that `resolveStoragePath`
>   now also refuses, on the percent-decoded path, the `_admin-console/`
>   namespace, a `..` segment and a backslash (a literal `%` in a file name
>   still resolves). A claimed attempt takes its one
>   file, its actor and the sha256 from `admin_file_attempts` — the body decides
>   nothing — hashes the downloaded bytes before parsing and refuses a
>   mismatch, and settles the attempt through `admin_finish_match_file` after
>   `import_match_rows`: completed, or failed for review on any other exit. So:
>   a claim before the writes, a digest check on the bytes, a finish after.
>   Parsing, `is_player1`, every row value and `calculate_match_stats` are
>   unchanged and no existing row is touched. Both RPCs are already live
>   (`schema_migrations` 20260919044716), so nothing was applied; the codex
>   migrations are cited, not copied. Still not deployed — the user's step.
>
> `calculate_match_stats`, `swingvision-validator.ts` and existing match data
> were not touched. Anything beyond this list on these paths still needs its own
> entry here.

> **A reviewed exception, added 2026-10-30: a service winner is not a winner.**
> Product decision by the user, asked and answered for this change, including
> its live write (`20261102033807_winners_exclude_service_winners.sql`).
> `calculate_match_stats` leaves `'Service Winner'` out of `winners` and
> `volley_winners`, and those two columns are recounted from `points` on every
> existing `match_stats` row, SwingVision included. The measured effect is
> `winners` 3282 → 2373 across 148 rows, each by exactly its `service_winners`.
> Nothing else in the function changes, and no other column, table or file-import
> code is touched. Apply it only after the matching code reaches production: the
> earlier head-to-head subtracts unreturned serves from `winners` itself. This is
> not a precedent for backfills.

> **Exceptions for the 2026-12-04 fix queue, approved by the owner.**
> Requested as "do all" on the `splitstep-integration` queue (T11, T30) and
> approved by Cj on 2026-12-04, after which the migration was applied and
> `process-match` redeployed (version 31, identical to this repo's file).
>
> - **`process-match`, `is_player1` (T11).** Both sides of the host-name
>   comparison now also collapse internal whitespace (`normalizedName`, a copy
>   of `normalizedPersonName`), and a file with shots but no Settings
>   "Host Team" throws instead of writing every shot as the opponent's. The
>   same rows are written otherwise. Deployed 2026-12-04.
> - **`swingvision-parser.ts`, tiebreak arrays (T30).** SwingVision's `0`/`0`
>   on sets without a tiebreak is no longer carried into the wizard
>   (`storableTiebreaks`). Games, names and every other field are unchanged.
> - **Existing match data (T30).** Migration
>   `20261204060500_null_tiebreak_zero_fill.sql` nulls tiebreak zero-fill on
>   87 sets across 45 matches (counted 2026-12-04). Readers already ignored
>   those values, so nothing on screen changes. Applied 2026-12-04 after a
>   rolled-back dry run: 45 matches, tiebreak arrays only. The prior scores
>   are kept in `backups_private.matches_score_20261204`.

**These files are the integration, not UI.** Changing them to suit a layout is
almost always the wrong fix:

```
src/app/api/webhooks/splitstep/route.ts     receives vendor deliveries
src/app/api/splitstep/jobs/route.ts        wiring: clients, deps, the after() block
src/app/api/splitstep/jobs/handler.ts      the decision: eligibility, quota, vendor
src/app/api/splitstep/upload-url/route.ts  wiring: clients, deps, the blob-name write
src/app/api/splitstep/upload-url/handler.ts  the decision: eligibility, a read-only allowance peek, then the SAS
src/lib/services/splitstep/**              payload build, keys, quota, Azure
supabase/migrations/**                     never edit an applied migration
```

Each `route.ts` above is now wiring only; the authorization ladder lives in the
sibling `handler.ts`, which takes its I/O as injected dependencies so the vendor
call and the quota reservation can be stubbed in a test. If you are looking for
where a request is _refused_, it is the handler. The split exists because Next
reserves a route file's exports to the HTTP methods, so there was nowhere else
to put a testable seam.

> **User-approved exception, 2026-12-05: the upload size cap goes to 16 GB.**
> `MAX_VIDEO_SIZE_BYTES` in `src/lib/services/splitstep/config.ts` went from
> `8_000_000_000 - 1` to `16_000_000_000 - 1`, and `UPLOAD_SAS_TTL_SECONDS` in
> `video-url/azure-sas.ts` from 6 h to 12 h so a full-size file on a slow uplink
> does not outlive its upload credential. Approved by the owner. The vendor's API page now
> says 16 GB and SplitStep confirmed it in writing on 2026-12-04 (see the note
> in `docs/splitstep-api-reference.md`); the units are still our reading. Nothing else under
> `src/lib/services/splitstep/**` changed: payload build, keys and quota are as
> they were. If the vendor's written bound turns out lower, lower the constant
> to match before anything else; refusing at the picker is recoverable and a
> refusal after upload is not.

> **Correction to the note above, 2026-12-05.** One more file under
> `src/lib/services/splitstep/**` changed in the same release:
> `submit-match-video.ts` (fix queue item T8). When the submit route answers
> 503 `WORKSPACE_UNRESOLVED` (the uploader's workspaces could not be read), the
> job still fails as before, but it is recorded with no refusal code, so it
> reads as retryable and not as a refusal. Payload build, keys, quota and attribution are as they were.

> **User-approved exception, 2026-09-19: `upload-url/handler.ts` now peeks the
> allowance before minting.** After the `explainVideoRefusal` check and before
> `videoObjectKey()` / `mintUploadSas`, the handler reads
> `processing_jobs.billable_seconds` for the match and calls `peekQuota()`
> (`src/lib/services/splitstep/quota.ts`) for the billing workspace. A window
> that will not fit answers 429 with `{ error, usedSeconds, capSeconds }`
> before a credential is ever signed, so a doomed upload does not push
> gigabytes to Azure only to be refused at `reserveQuota()` afterward. The
> peek is a plain read — no insert, no lock — and fails open: a failed or
> unreadable figure is logged and the handler proceeds to mint, because
> `reserveQuota()` at `/api/splitstep/jobs` remains the sole authority and
> still refuses at the spend either way.

> **A reviewed exception, added 2026-09-27: the admin console's video path,
> from `codex/admin-uploads`.** The admin console submits a video for a
> program's match through the same two routes the wizard uses, so `jobs/` and
> `upload-url/` each gain one `adminVideo` branch rather than a second copy of
> the decision. `authorizeAdminVideo()` re-verifies the caller through the
> `admin_video_access` RPC (program active, the actor is the operation's owner
> and an admin, roster eligibility) and builds the billing workspace with the
> same `getAdminUploadContext()` every other console path uses, so
> `canSubmitVideo` comes from the one `program.status === "active"` rule;
> `uploadEligibility()` itself is called unchanged. Quota for an admin job
> goes through `admin_reserve_video_quota`, which calls the same
> `reserve_processing_quota()` as `reserveQuota()` — one ledger, two authorised
> callers. A later submit that disagrees with the job row's saved
> `initialTopPlayerIsPlayer1` / `adScoring` / `fixedCamera` is refused 409; the
> three inputs keep their meaning and `job-request.ts` is untouched. Two fixes
> rode along for every caller: `submitting.error` is now checked, and
> `recordBlobName` writes only the match's live job. Also on the frozen list
> and covered by this entry: `video-url/azure-sas.ts` accepts an optional
> `AZURE_STORAGE_ENDPOINT` for the Azurite emulator, only outside production
> and only for plain http on a loopback host (`tests/azure-local-endpoint.spec.ts`
> asserts the production refusal); and `swingvision-parser.ts` /
> `swingvision-validator.ts` change one line each in `getExcelJS()` —
> `exceljs.default ?? exceljs`, the ESM/CommonJS interop the admin file route
> needs to run them in Node — with parsing, validation, attribution and the
> blank-Guest fallback untouched. The webhook route is not touched.

> **A reviewed exception, added 2026-10-11: the admin console uploads for
> teams that are not approved, from `claude/admin-upload-approval-e3051c`.**
> This supersedes two phrases in the entry above: `admin_video_access` no
> longer requires "program active", and the console workspace's
> `canSubmitVideo` no longer comes from the `program.status === "active"`
> rule. Approval gates what a program's own members may spend; an
> administrator uploading on a team's behalf is the reviewer, so the console
> accepts an `unclaimed` or `claim_pending` program and refuses only
> `suspended`. The rule is `adminCanUploadFor()` / `adminUploadApproval()` in
> `src/lib/admin/uploads/approval.ts` — a deliberate, console-only fork of the
> claim-state rule, mirrored in SQL as `status <> 'suspended'` by migration
> `20261012020333` across the eight admin upload functions. On the frozen
> list, `jobs/handler.ts` and `upload-url/handler.ts` each gain one argument:
> `uploadEligibility()` is still called unchanged but is handed
> `approval: adminUploadApproval(…)` when `adminVideo` is set, and `undefined`
> otherwise, so the dashboard path reads the workspace's own status exactly as
> before. Nothing the pipeline sends, bills or computes changes, and the spend
> still lands on the target program's own ledger. Not covered: an automatic
> retry (`resubmit-job.ts`) of a console job for an unapproved team still
> prices through the `status === "active"` rule and is refused.

> **A reviewed exception, added 2026-11-30: a stopped console upload can be
> uploaded again, from `claude/admin-upload-stuck-zero-4e90f6`.**
> `admin_restart_video_upload` (`20261130213151`, service role only) fails the
> stopped job and reserves a new one from the request the operation stored:
> same match, item, trim window and camera answers. It spends nothing; the
> spend is still `admin_reserve_video_quota` at submit. Because the window and
> the court-end answer (§4 input 1) describe one recording, the resume screen
> asks the end again over the picked file's own frame at the stored start and
> uploads only when it matches the saved answer, and refuses a file that is
> shorter than the window or whose length cannot be read. Keep both checks.
> `20261130213216` adds `tournament_name` and `round` to the matches
> `admin_submit_match_video` creates; nothing existing is rewritten.

> **A reviewed exception, added 2026-10-28: the admin console uploads a
> match video into a player's personal workspace, from
> `claude/admin-upload-for-player`.** Owner decision (Cj): "a toggle, free on
> behalf of admin or using the players". The console's video path, which until
> now named a program, can name a player instead (`personalUserId` + `billing`
> on `/api/admin/uploads/video`). The match is the player's own —
> `created_by` = `player1_id` = the player, `program_id` null — and the
> administrator is recorded as the uploader on the submission
> (`actor_user_id`) and the job (`created_by`). On the frozen list:
>
> - `jobs/handler.ts` and `upload-url/handler.ts` each change one thing: the
>   upload contract is asked for `adminVideo.ownerId ?? userId` (both
>   `viewerId` and `athleteOnRow(match, …)`), because the session is the
>   administrator's and the match is the player's. `ownerId` is set only by
>   `authorizeAdminVideo()` from `admin_video_access`, which ties the match to
>   that player under a row lock; everyone else gets `userId` as before.
>   `uploadEligibility()` is called unchanged and answers a personal workspace
>   before it reads approval.
> - `jobs/route.ts` is unchanged: its admin reservation already passes the
>   billing workspace to `reserveAdminVideoQuota()`, which now sends a personal
>   target's own `monthlyCapSecondsFor()` figure as `p_individual_cap`.
> - SQL (`20261028231751`, `20261028233225`, `20261028233527`,
>   `20261028234124`, applied live 2026-10-28): `admin_upload_submissions` gains `personal_user_id` and
>   `billing` (`free` | `player`) behind a check that exactly one target is
>   set; `admin_submit_match_video`, `admin_video_access`,
>   `admin_reserve_video_quota`, `admin_begin_upload_item`, `finish_item` and
>   `admin_reconcile_submission_item` gain personal branches with unchanged
>   signatures, `service_role`-only EXECUTE and their own `is_admin` checks.
>   Billing is read from the submission, never the request that spends:
>   **free** reserves on the administrator's own uncapped individual row (what
>   an admin's own upload writes — the player's allowance is untouched);
>   **player** calls `reserve_personal_quota` for the player (free hours, their
>   `video_hours_override` winning, then credits). `program_audit_log.program_id`
>   may be null for the two console actions only, so a personal item keeps its
>   audit row (`details.personal_user_id`, `billing`).
>
> Unchanged: what is sent to the vendor, the five vendor fields and the three
> silent-corruption inputs (the wizard asks them exactly as before), the team
> console path, and `reserveQuota()` for every dashboard upload. Not covered:
> an automatic retry (`resubmit-job.ts`) of a personal console job bills the
> job's creator — the administrator, uncapped — whichever billing was chosen;
> a player cannot delete a console match (the existing purge guard); a player
> target takes video only, as a new match.

> **A reviewed exception, added 2026-09-27: input-rejected retries and the
> frame-rate warning, from `claude/match-analysis-failure-retry-8769f3`**
> (tasks T1–T3 in its queue). Both touches are a refusal or a constant, never a
> change to what the pipeline sends, bills or computes:
>
> - `resubmit-job.ts` selects the parent's `error_category` and refuses to
>   resubmit one the vendor marked `invalid_input` (reason `input_rejected`,
>   409 from the resubmit route). Resubmitting sends the identical blob, so it
>   can only fail the same way and spend quota. The refusal sits after the
>   existing not-failed check and before the video check, returns before
>   `reserveQuota()`, and lives inside `resubmitJob()` so the webhook,
>   `reconcile.ts` and jobs-route auto paths inherit it unchanged; the route's
>   ownership check still runs first, so only the uploader sees the message.
>   Live case: job 45ff4bd7, `VIDEO_FRAME_RATE_TOO_LOW`.
> - `config.ts` gains `MIN_CONTAINER_AVERAGE_FPS = 29.97`, read only by the
>   upload validator. A file whose whole-track container average (MP4/MOV, via
>   `src/lib/video/container-frame-rate.ts`) is under it is refused before
>   upload, in every browser. This is not an invented floor: the vendor's API
>   docs (https://splitstep.ai/api-docs.html, re-read 2026-09-27) guarantee
>   "29.97 fps (NTSC) and higher is accepted"; genuine NTSC (30000/1001)
>   reads 29.97 to two decimals and passes. The vendor measures lower than
>   the container (29.80 against a 29.94 average for the same file), which is
>   why the band under 29.97 is refused rather than gambled on. Q14 in
>   `docs/splitstep-vendor-questions.md` was answered 2026-09-28: the vendor's
>   hard gate is now 25 fps, and it still recommends 29.97 or higher. The
>   existing 30 fps floor on the browser sample (`MIN_VIDEO_FPS`) is unchanged.
>   **Revised 2026-09-29:** `MIN_CONTAINER_AVERAGE_FPS` is 29.5 and a new
>   `RECOMMENDED_CONTAINER_AVERAGE_FPS` (29.97) bounds a band that uploads with
>   one warning instead of a refusal — both sub-29.97 jobs publish on
>   derivation 0.6.0, and full-length phone footage averaging 29.74–29.94 was
>   being turned away. Reasoning under Q14 in the vendor-questions doc. The
>   same day the container average became the judge whenever it is known: the
>   browser's 20-frame sample refuses on its own only when the container could
>   not be read (a 29.94 file was refused on a 29.2 sample from its first
>   twenty frames).
>   **Revised 2026-12-21:** a steady 25 fps recording is accepted with a
>   warning (`STEADY_LOW_VIDEO_FPS`), and the 29.5 to 29.97 band draws a grey
>   notice instead of a warning. Reasoning under Q14.
>   **Added 2026-12-22:** the browser's cut ends between frame groups, up to a
>   few frames later than asked, and a 25 fps file missing a frame at its end is
>   cut a few frames early even when the whole clip was kept (`cut-end.ts`). The
>   job window still comes from the written file's own length.
>
> `job-request.ts`, the three inputs in §4, `canSubmitVideo` and the webhook are
> untouched.

> **A reviewed exception, added 2026-09-28: video failure recovery, from
> `claude/video-retry-failure-surfacing-055fd8`.** A stuck or failed video job
> now has a real recovery path instead of a dead "failed" row. Each frozen file
> gained one narrow capability, never a change to what it sends, bills or
> computes:
>
> - `resubmit-job.ts` — **refusal only.** `resubmitJob()` now classifies the
>   parent through `classifyFailure()` (the one recovery-class function, also
>   used by the matches list and match page) instead of its own
>   `error_category === "invalid_input"` check, and refuses before
>   `reserveQuota()` for any class but `retry`: `fix_recording` (unchanged
>   behaviour, now reached through the shared classifier) and the new
>   `upload_again` (no video to resend from) each return their own refusal
>   reason; any other class is refused too, as a fail-safe rather than a
>   fallthrough. `isDownloadFailure` and `MAX_TOTAL_ATTEMPTS` moved to
>   `src/lib/data/match-analysis.ts` (client code needs them without pulling in
>   this file's `@azure/storage-blob` dependency) and are re-exported from here
>   unchanged, so no caller's import broke.
> - `submit-match-video.ts` — **code write, no overwrite on a handler failure.**
>   A submit refusal now writes `processing_jobs.error_code` (via the new
>   `refusal-code.ts`) alongside the existing `error_message`, always
>   including `null` so a stale code from an earlier refusal cannot survive
>   onto one that doesn't carry one. It never writes on a 502, because that
>   status means the handler's own vendor-POST failure path already marked the
>   row `failed` with the vendor's text; writing here would stomp it. Still
>   never marks the row `failed` itself — status stays `uploaded`, as before.
> - `derive-and-publish.ts` — **code and flag write.** A failed derivation now
>   records `error_code`: `DERIVATION_REFUSED` when `persistTranscript` refused
>   deterministically (won't reconcile, no results, provider mix), or
>   `DERIVATION_ERROR` for everything else (a thrown exception, an RPC
>   failure), read from `persist-transcript.ts`'s new `failure` field (see
>   below). A successful derivation whose winner fold did not reconcile now
>   merges `{ fold: { reconciled: false, reason } }` into the existing
>   `derivation_quality` (read-modify-write, keeping `grade-results.ts`'s
>   other keys); the merge is logged and swallowed on error so it can never
>   turn a published match back into a failure. Every row value the
>   derivation itself computes is unchanged.
> - `persist-transcript.ts` — **return-shape only.** `PersistOutcome`'s failure
>   arm and `buildTranscriptForJob()`'s return both gained a
>   `failure: "refused" | "error"` field, stated at each return site, so a
>   caller can tell a deterministic refusal from a transient error. No write,
>   no query and no returned value besides that field changed.
> - a new `/api/splitstep/jobs/[jobId]/rederive` **route + handler** — the
>   "Rebuild statistics" action for a `derivation_failed` job classified
>   `rederive`. `route.ts` is wiring (session, service-role client,
>   `deriveAndPublish()`); `handler.ts` holds the ladder — signed in, owns the
>   job (404 either way, never confirming another user's job), rebuildable
>   (`derivation_failed`, `classifyFailure()` says `rederive`, results already
>   stored), claim (`status = 'deriving'` only where still
>   `derivation_failed`, so two clicks can't both derive), then one bounded
>   derive. No vendor call, no quota spent, no attempt counted — it reruns
>   `deriveAndPublish()` on results already on disk, and
>   `persist-transcript.ts` deletes the match's derived points before
>   inserting, so it is safe to repeat.
> - `secure-results.ts` — **extraction, plus the webhook's own block replaced
>   by a call.** The webhook's `completed` branch used to call
>   `storeVendorJson` and `finalize_splitstep_results` inline; that block moved
>   into `secure-results.ts`'s `secureResults()` verbatim — same arguments,
>   log prefix and timeout — so the reconciler's results sweep can run the
>   identical download → store → finalize step without a webhook delivery.
>   `deliveryId` is optional for that reason: without one there is no delivery
>   row for the RPC to update, but the `results_object_key` write on
>   `processing_jobs` happens exactly as it does for a real delivery. The
>   webhook route now calls `secureResults()` instead of inlining the steps;
>   what it sends, stores and finalizes is identical.
> - `reconcile.ts` — **sweep.** A new `recoverUndeliveredResults()` runs in
>   `after()`, after the existing status-poll path (unchanged — still one
>   `GET {BASE_URL}/jobs/{job_id}` per stuck job, capped, rate-limited),
>   scoped to a page's own RLS-visible match ids. It claims (via a
>   compare-and-swap on `last_polled_at`) a `completed` job with no
>   `results_object_key` and no `derivation_version` whose `completed_at` is
>   more than ten minutes old, then re-runs the webhook's post-download path —
>   `secureResults` → `gradeResults` → `deriveAndPublish` — for it. A job with
>   no usable strokes url, or a second failed attempt, is marked
>   `RESULTS_DELIVERY_LOST` (the same code and copy the status poll already
>   used for a lost delivery), which refunds the reservation and sends the
>   failure mail through the existing `applyPolledFailure()` path. Capped
>   separately from the poll (`RESULTS_SWEEP_CAP = 2`) and budgeted short of a
>   serverless function's duration ceiling so a stuck job cannot freeze at
>   `deriving` forever.
> - `refusal-code.ts` — **new, pure.** `refusalCodeFor(status)` maps a
>   `/api/splitstep/jobs` submit-refusal HTTP status (429/403/422/503) to the
>   `error_code` `submit-match-video.ts` now records; any other status returns
>   `null`. Split out so a spec can import it without `submit-match-video.ts`'s
>   browser-only dependencies; that file re-exports it unchanged.
>
> `calculate_match_stats`, `swingvision-*`, `process-match` and existing match
> data were not touched by any of the above. No migration was added — every
> new code is written into the existing `error_code` / `error_category` /
> `error_step` / `derivation_quality` columns — and no existing row was
> rewritten: classification of a failed or stuck row happens at read time, in
> `classifyFailure()`, from columns the row already carries.

> **A reviewed exception, added 2026-09-27: tiebreak point winners, in
> `derivation/winners.ts`.** A tiebreak changes server every two points without
> closing a game, and the vendor's server-relative game string flips with it
> ("7-5" → "5-7"). `resolveWinner` only read the point ladder when the raw game
> string and the server were both unchanged, so the last point before every
> serve rotation fell through to the game and set rules, saw no change, and
> resolved no winner — `reconcile()` refused every match with a tiebreak
> ("N point(s) resolved no winner"; job b74a1e04 was the first). A new rule 2
> fires only when the server changed and the ABSOLUTE game count did not, and
> resolves by a one-point climb in the absolutized integer point score, with
> `via: "tiebreak"`. The 0/15/30/40 ladder never climbs by one as a number, so
> a stale game score across an ordinary game change cannot trigger it. Nothing
> else moved: `reconcile()`, the fold's game keys, the player1 mapping, the
> unresolved-points gate and `calculate_match_stats` are untouched, and no
> schema changed. `DERIVATION_VERSION` is `0.3.1-unreconciled`. Known limit:
> the fold still keys games on the server, so a tiebreak folds as several
> pseudo-games and a tiebreak match cannot reconcile — it publishes through
> `ACCEPT_UNRECONCILED_FOLD` with `ok = false`, never as verified. A 2^n search
> over unresolved winners against `matches.score` was considered and rejected:
> on b74a1e04 no assignment fit, because game boundaries, not winners, were
> what disagreed with the entered score.

> **A reviewed exception, added 2026-09-28: the ad-scoring rule the derivation
> folds under, in `persist-transcript.ts`.** `buildTranscriptForJob` passed
> `matches.format.ad_scoring` into `buildTranscript`, but the vendor scores the
> video under `processing_jobs.ad_scoring` — the `Ad` it was sent, written from
> the request object itself in `jobs/handler.ts` and `resubmit-job.ts`, both of
> which already read the job first. When the two disagree the transcript labels
> every 40-40 under rules the vendor never scored under (job b74a1e04 went up
> `Ad:false` for a no-ad event while its match row says ad). It now reads the
> job's value when it is a boolean, then the match format, then ad — the same
> order as `initialTopIsPlayer1` — via `resolveAdScoring`, and the job select
> fetches `ad_scoring`. Ad scoring reaches only `pressureFor`, so what can
> change is `is_break_point` / `is_set_point` / `is_match_point` on deciding
> points; point winners, `reconcile()`, the fold, the player1 mapping and
> `calculate_match_stats` are untouched, no schema changed and no `matches` row
> is written. It corrupts silently the way the §4 inputs do, one level down.
> `DERIVATION_VERSION` is `0.3.2-unreconciled`.

> **A reviewed exception, added 2026-10-31: a corrected ad scoring outranks the
> job.** The owner decided a person's correction should reach the vendor on a
> retry and the derivation on a rebuild. `label_sessions.ad_scoring`
> (`readCorrectedAdScoring`) now beats the job in `resolveAdScoring`, and a new
> session starts from it. `retryAdScoring` (`resubmit-job.ts`) sends the
> correction, then the match format, then the failed attempt's value; a match on
> a scheduled line keeps the attempt's value ahead of its format. Edit match can
> change ad scoring alone while a retry of the newest analysis could run and
> none has completed (`retryWouldRun`, read with the service role, since a viewer
> sees only their own jobs). Top player and fixed
> camera keep their order. `processing_jobs.ad_scoring` still records what each
> attempt sent. A rebuild still refuses to replace hand-labelled rows unless
> forced.

> **A reviewed exception, added 2026-09-28: a collapsed score tail, in
> `derivation/rallies.ts` and `transcript.ts`.** On job 45ff4bd7 the vendor's
> score stream reset to point 0-0 / game 0-0 / set NaN for the last four rallies
> and never recovered, so the last real rally and every reset one resolved no
> winner and the match was refused. `collapsedTailStart` finds such a run
> (trailing only, and only after a real set score). `buildTranscript` keeps the
> rallies: it folds them into the last real rally's game and set keys, and every
> point from that rally on that the stream could not resolve takes the last
> stroke's guess (`lastStrokeWinner`, the same rule `winner_disputed` already
> used) with `via: "guess"` and the point flag `winner_guessed`. The guess agreed
> with the score stream on 77 of 96 points on that match: it is an estimate,
> and the flag says so. Every other unresolved point still refuses the match,
> the warm-up rally included; `reconcile()`, the player1 mapping,
> `calculate_match_stats` and the schema are untouched. `DERIVATION_VERSION` is
> `0.4.1-unreconciled`.

> **A reviewed exception, added 2026-09-28: phantom strokes, in
> `derivation/played.ts`, `transcript.ts` and `flags.ts`.** A non-serve stroke
> before the deciding serve (the receiver striking a faulted first serve back)
> was written to `shots` at `shot_number` 0, tied with the faulted serve, and
> `pickReturnShot` and the film room took it as the point's return.
> `playedRally` now removes it before any row is built, so it never reaches
> `shots`; the point carries `phantom_strokes_dropped` and the raw payload
> keeps the stroke. Two flag-only changes ride with it: `second_serve_called_out`
> (review-only; inferring a double fault from it was rejected after 2 of 10
> checked on video were right) and no `service_court_repeat` on a no-ad 40-40
> point, where the receiver picks the side. Winners, `result_type` rules,
> `reconcile()`, `calculate_match_stats` and the schema are untouched.
> `DERIVATION_VERSION` is `0.4.2-unreconciled`.

> **A reviewed exception, added 2026-09-28: trajectory line calls, in
> `derivation/trajectory.ts`, `line-calls.ts`, `played.ts`, `flags.ts`,
> `persist-transcript.ts` and the webhook.** Derivation now reads the vendor's
> trajectories file for its own in/out call per stroke. When the ball before a
> derived winner bounced outside the singles lines, the point is flagged
> `winner_to_error_by_bounce` for review. It shipped as an autofix that dropped
> the winner's stroke (6 of 6 on one hand-labelled match) and was demoted to a
> flag in 0.6.0 (2026-09-29) at 14 of 18 across three; `played.ts` carries the
> criteria, measured with `scripts/splitstep-eval.ts`. A near-line ball flags
> `ending_suspect_line` for review. To be read before derivation, the webhook now stores the
> trajectories file (8 s clock) ahead of `deriveAndPublish`; the players file
> still comes last. A job without a trajectories file derives as before.
> `reconcile()`, winners, `calculate_match_stats` and the schema are untouched.
> `DERIVATION_VERSION` is `0.5.0-unreconciled`.

> **A reviewed exception, added 2026-10-03: vendor join keys for the
> hand-labelling console, in `derivation/transcript.ts` and
> `persist-transcript.ts`.** `DerivedShot` carries the vendor stroke's
> `event_id` and `DerivedPoint` the rally's `rally_id`, and
> `buildTranscriptForJob` also returns the parsed results file as `raw` and the
> grouped `rallies`, so the admin label seed (`src/lib/services/labels`) can
> join each label row back to the stroke it came from and rebuild its marks.
> Additive only: neither field is a `points` or `shots` column — the insert
> rows list their columns explicitly — and `persistTranscript` ignores `raw`
> and `rallies`. `derivation/flags.ts` only gained `export` on
> `SIDE_DEAD_ZONE_M` and `MAX_DEAD_TAIL`, values unchanged, so the label marks
> read the same thresholds. Winners, `result_type`, `reconcile()`,
> `calculate_match_stats`, the schema and `DERIVATION_VERSION` are untouched.
>
> The same branch changes the deletion path (§3.4), in three migrations dated
> 2026-10-04 and two dated 2026-10-07. The latter revoke `insert`, `update`
> and `delete` on the three `label_*` tables from `authenticated` (the console
> writes through server actions on the service role, behind `requireAdmin`),
> and `prepare_my_account_deletion()` raises `label-session-protected` — before
> any claim or release — when the caller has a personal match with a label
> session, so the account page says nothing was changed and to contact
> support. `admin_claim_match_storage_purge` also answers false for a match
> that has a label session, so the match delete route and account deletion
> refuse it before any object is touched; `label_sessions` carries the
> `reject_purging_match` trigger, so a session cannot be started on a match
> whose deletion is in progress; and `label_sessions.match_id` is
> `ON DELETE RESTRICT` while `label_sessions.job_id` is `ON DELETE SET NULL`.
> The refusal sentence gained "hand-labeled"; the account-deletion copy of it
> ends "Contact support to remove them." `purgeMatchStorage`'s ordering and
> the three object keys it covers are unchanged.
>
> **Changed 2026-11-01: a user can delete any match they created.** The match
> delete route no longer refuses a console or hand-labeled match. It claims
> through `admin_claim_match_delete`, which never refuses, and the
> `matches_archive_labels_and_console` trigger then acts on that claimed match:
> analyst sessions are copied to `label_archive` (service-role read only, with
> `vendor.pred_player_id` recorded as a seat rather than a name; a labeller's
> free-text note is kept as written), and console attempts, reservations and
> schedule targets are removed. Submission items stay as the console's history
> with their links cleared and `result.match_deleted_at` stamped. The route
> purges as the service role after its `created_by` lookup, because through RLS
> it would miss jobs and files someone else made on the match. Account deletion and the console's abandon still use
> `admin_claim_match_storage_purge` and refuse as described above, and a delete
> with no claim still meets `ON DELETE RESTRICT`.

> **A reviewed exception, added 2026-09-30: cancelling a queued analysis, from
> `claude/matches-rosters-design-consistency-c31a1d`.** An athlete can now
> withdraw a video that is still waiting in the vendor's queue, and send a
> cancelled one again. `cancelled` is a new terminal status that outranks every
> other (`splitstep_status_rank` = 9), so no webhook or poll can move a job off
> it. Each frozen file gained one narrow capability:
>
> - a new `POST /api/splitstep/jobs/[jobId]/cancel` **route + handler** —
>   "Cancel analysis". `route.ts` is wiring; `handler.ts` holds the ladder:
>   signed in, a UUID, owns the job (`created_by`, the same 404 for missing and
>   not-yours), still `submitting|queued` (with no vendor id yet it answers
>   409 `not_ready`, "still being handed off"), then the vendor's
>   `DELETE {SPLITSTEP_API_URL}/{id}`. Only when the vendor no longer holds the
>   job — a 2xx, or a `404 JOB_NOT_FOUND` for a row still `submitting|queued`
>   — does the `cancel_processing_job` RPC flip the row and release its
>   **queued** reservation in one transaction (retried twice on a transport
>   error). The `JOB_NOT_FOUND` branch is what lets a second click recover a
>   first cancel whose DELETE landed but whose flip failed: the reconciler
>   never moves a row on `JOB_NOT_FOUND`, so nothing else would. A bare 404
>   without that code, a `409 JOB_NOT_REMOVABLE` (the vendor started), a 5xx
>   or no answer change nothing. The RPC is
>   service-role only and, since `20260930083017`, matches `submitting|queued`
>   only — the same line as the route — so a started job can never be refunded.
> - `webhooks/splitstep/route.ts` — **skip.** A `job_completed` that lands for a
>   row already `cancelled` (the vendor picked it up as the DELETE raced it) is
>   recorded as a delivery and logged, and nothing is secured, graded or
>   derived. Every other branch is unchanged.
> - `derive-and-publish.ts` — **guard.** The move to `deriving` is now
>   `.neq("status", "cancelled")` and returns without deriving when it matched
>   no row, so a late completion or a hand re-run cannot resurrect a cancelled
>   job through the plain update the rank guard never sees.
> - `reconcile.ts` — **sweep.** `refreshQueuedJobs()` runs after the existing
>   stale poll (unchanged) for the match ids of the RLS-scoped page read only.
>   `listInFlightJobs()` makes one vendor `GET /jobs` list call per page read,
>   cached 60 s, and moves a row `queued` → `processing` (guarded on it still
>   being `queued`, so a webhook always wins) with `vendor_started_at` set to
>   the vendor's `updated_at` for that status. Absence from the list is never
>   read as an outcome. This is what lets the UI stop offering Cancel once the
>   vendor has started.
> - `resubmit-job.ts` — **accepts a cancelled parent.** "Send for analysis
>   again" is a normal resubmission: a new child row, `reserveQuota()` reserves
>   the month's time anew, and the parent's `initial_top_player_is_player1`
>   and `fixed_camera` are reused (falling back to the match row) exactly as for
>   a failed parent. Ad scoring follows `retryAdScoring`.
>   It is **manual only** — `auto` callers (webhook, reconciler, jobs route) are
>   refused, because the cancel was a person's decision — and skips
>   `classifyFailure()`, which has nothing to say about a job that did not fail.
>   A `cancelled` row spends none of the chain's `MAX_TOTAL_ATTEMPTS`
>   (`countsAsAttempt()`, shared by the ceiling and `chainAttempts()`), so
>   cancel → resend cycles never use up the retries meant for vendor failures;
>   `loadChain()`'s walk bound rose from 10 to 50 links to match.
>   `cancelled` joins `TERMINAL_STATUSES`. `adopt-deliveries.ts` changed a doc
>   comment only.
>
> Unchanged: what is sent to the vendor (`job-request.ts`, the three §4 inputs,
> the blob), what is billed (a started job keeps its reservation; only a job the
> vendor removed from its queue is released, and a resend reserves through the
> same `reserveQuota()`), and what is computed (`persistTranscript`,
> `calculate_match_stats`, `swingvision-*`, `process-match` and existing match
> data). Migrations
> `supabase/migrations/20260930062236_processing_jobs_cancelled.sql` and
> `20260930083017_cancel_processing_job_queued_only.sql`, both applied live
> 2026-09-30.

> **Extended 2026-12-22: an admin may cancel somebody else's queued job, from
> `claude/cancel-duplicate-jerry-shi-matches-4e9cd8`.** Admin › Matches offers
> "Cancel" on a queued row. Two new files under `lib/services/splitstep/` and
> no change to a frozen one: `admin-cancel.ts` is the athlete's ladder with
> "owns the job" replaced by `users.is_admin` (checked per call, before any
> read), and `vendor-delete.ts` is the same `DELETE`, read by the route's own
> `readVendorDelete`. The order is unchanged — the vendor first, our row only
> once the vendor no longer holds the job, never on a 409, a 5xx or no answer —
> and `cancel_processing_job` runs for the job's creator, whose reservation it
> is. It then calls `release_processing_quota()` as well, because the cancel
> RPC marks the reservation released without returning BOUGHT hours
> (`video_credit_spends`). The athlete's own cancel does not yet; fixing the
> RPC is the open item. No migration. Unchanged: what is sent to the vendor,
> what a started job bills, and what is computed.

> **A reviewed exception, added 2026-10-02: pilot individuals at 10 hours, from
> `claude/admin-pilot-individuals-auth-c53e82`.** Owner decision: new users
> 2h a month, pilot individuals (`users.individual_pilot`, managed from
> Admin › Pilots, at most 20) 10h a month in their **personal workspace
> only**, colleges 75h. Three frozen files changed what the spend allows and
> nothing else:
>
> - `quota.ts` — `monthlyCapSecondsFor()` returns the pilot figure for
>   `kind === "personal" && individualPilot`, so `reserveQuota()`,
>   `peekQuota()` and every display read the same 10h. A team workspace never
>   takes it, whoever uploads.
> - `config.ts` — `PILOT_INDIVIDUAL_MONTHLY_CAP_HOURS = 10`, and the shared
>   pilot pool (`INDIVIDUAL_POOL_MONTHLY_CAP_HOURS`, passed to
>   `reserve_individual_quota` as `p_pool_cap_seconds`) rose from 10h to
>   20 × 10h so it never refuses before a pilot's own cap. The 20-player limit
>   in `users_individual_pilot_guard` is what bounds the total; raise one only
>   with the other.
> - `resubmit-job.ts` — the auto-retry's personal workspace re-reads
>   `users.individual_pilot` so a retry draws the same cap a fresh submission
>   would; a failed read refuses (returns null) rather than defaulting.
>
> Unchanged: what is sent to the vendor, the reserve RPCs and their SQL,
> program and custom-org caps, and the open-beta ceiling. No migration.

> **A reviewed exception, added 2026-10-07: admin-granted pilot eligibility for
> non-college teams, from `claude/non-college-pilot-eligibility-eda3a1`.**
> Owner decision: a custom org (club / high_school / academy / other) stays on
> the individual 2h figure until an admin grants it the pilot's 75h program
> pool from Admin › Teams › Pilot card ("Grant team pool" / "Revoke team pool").
> The grant is an explicit flag, `programs.pilot_eligible`, never derived from
> org_type or the pilot dates; granting also stamps `pilot_approved_by/at` (the
> admin) and `pilot_ends_on` (2026-12-31 when unset, passed, or ended by hand).
> Colleges are unchanged and the RPC refuses them. Frozen files that changed:
>
> - `quota.ts` — `quotaTierFor()` returns `"program"` for `kind === "team"`
>   when `orgType === "college"` **or** `pilotEligible === true`; the Pick on
>   it and `monthlyCapSecondsFor()` widened to carry the flag. Everything that
>   reads a cap (wizard meter, Settings › Usage, Team home, admin Pilot card,
>   `/api/splitstep/hours-left`, `reserveQuota()`, `peekQuota()`) follows.
> - `resubmit-job.ts` — the auto-retry's team workspace re-reads
>   `programs.pilot_eligible` beside `org_type`, so a retry draws the cap a
>   fresh submission would.
> - `active-workspace-server.ts` and `admin-upload-server.ts` read the column
>   into `Workspace.pilotEligible` (optional, like `individualPilot`: a
>   constructor that forgets it fails closed to 2h).
> - SQL (`20261007142230_program_pilot_eligible.sql`, applied live
>   2026-10-07): `admin_reserve_video_quota`, `individual_tier_usage` and
>   `individual_pool_usage` read `org_type = 'college' or pilot_eligible` where
>   they read `org_type = 'college'`, so an eligible org's admin uploads take
>   the program cap and its spend leaves the shared pilot pool / open-beta
>   ceiling; `admin_set_pilot_eligible` is the only writer and logs
>   `pilot.eligibility_changed`; `pending_program_invites` returns the flag so
>   the join footer quotes the enforced figure.
>
> Unchanged: what is sent to the vendor, the reserve RPC cores
> (`reserve_processing_quota`, `reserve_individual_quota`), the 2h / 10h / 75h
> figures, and the open-beta ceiling.

> **A reviewed exception, added 2026-10-16: beta credit packs, from
> `claude/credit-packs-b7b28b` (PR #468).** Owner decisions (Cj, 2026-10-16,
> `docs/plans/2027-player-pricing.md`): no shared house pool, so the 20h
> open-beta ceiling and the pilot pool are removed from the spend; a personal
> player can buy credits (1h $14, 5h $60, 12 months), which spend only in
> their personal workspace, after free hours, oldest-expiring first. Frozen
> files that changed:
>
> - `quota.ts` — `reserveQuota()` sends a personal workspace through
>   `reserve_personal_quota` (free hours, then credits, one transaction) and
>   every team — collegiate or custom org — through `reserve_processing_quota`;
>   `reserve_individual_quota`, `pickPeek()` and the `QuotaLimit` bands are
>   gone. `peekQuota()` adds the player's usable credits to what fits. A
>   personal refusal names the next step (add hours on Plan, shorten the trim,
>   or wait for the 1st); a team's keeps the allowance wording.
> - `config.ts` — `INDIVIDUAL_POOL_MONTHLY_CAP_HOURS` and
>   `OPEN_BETA_MONTHLY_CEILING_HOURS` are deleted; `freeHoursReturnOn()` says
>   "Nov 1", or null in December when free hours end rather than reset.
> - SQL (`20261016123934_video_credits_ledger.sql`): `video_credits`,
>   `video_credit_spends`, `reserve_personal_quota`, and release/reconcile
>   returning seconds to the same credit lots. `processing_usage` still means
>   "free hours this month" (a job paid fully by credits has a 0-second row),
>   so every reader of it is unchanged. It also revokes the authenticated
>   user's INSERT/UPDATE/DELETE on `processing_usage`.
>
> The wizard: a personal workspace is no longer refused at step 1 (B4 says
> "out of hours" on the file step instead), and the trim step's Continue — and
> the re-check in `handleCreateMatch` — open the Add video hours dialog rather
> than setting `error`, with the same `billableSeconds()` figure. Checkout is
> Stripe's own fields inside the dialog, never a redirect: the picked
> `File` and the trim survive it. Teams and the admin console are unchanged.
> Unchanged: what is sent to the vendor, the five vendor fields, the trim
> invariants, and `reserveQuota()` as the only authority.

> **A reviewed exception, added 2026-12-22: a verified upload on plan hours,
> from `claude/launch-billing-gaps` (PR #1032).** Owner decision (Cj,
> 2026-12-21, launch pricing): a Player with plan hours left pays only for the
> person's check ($30 per video hour) and the analysis comes out of the plan.
> One frozen file changed, with its two database functions
> (`20261222090000_verify_check_credit.sql`):
>
> - `quota.ts` — `peekQuota()`'s verify path counts plan hours left plus a paid
>   check (`readCheckSeconds`, `verifiedFitSeconds`); `readCreditBalance()`
>   leaves kind `check` out, so a check never reads as analysis hours.
>   `reserve_plan_personal_quota` spends the check and takes the analysis from
>   plan hours when both cover the video; `reconcile_processing_quota` never
>   refunds or sums a check as hours.
>
> Unchanged: what is sent to the vendor, team reservations, and
> `reserveQuota()` as the only authority.

> **A reviewed exception, added 2026-11-13: an admin's retry of a failed
> analysis, from `claude/admin-labeler-redesign-c60016`.** Until now only the
> uploader's own "Retry analysis" could resend a failed job; the athlete's
> route 404s for anyone else, bills the caller's workspaces and reads the
> roster as the caller. Owner decision: an admin may retry on the uploader's
> behalf, billed to the match's own workspace exactly as the automatic retry
> resolves it. One frozen file changed:
>
> - `resubmit-job.ts` — a third mode, `adminRetry: { requestedBy }`, reached
>   only from `adminResubmitFailedAnalysis()` (`admin-resubmit.ts`, called by
>   the `resubmitFailedAnalysisAction` server action), which re-checks
>   `users.is_admin` before it reads a job or builds the service-role client.
>   It is the manual path with two differences: the upload contract's
>   session-bound roster read is skipped (logged, with the admin's id), and
>   `reserveForChild()` prices through `resolveAutoRetryWorkspace()` for the
>   job's creator instead of a workspace handed in. It refuses a cancelled
>   parent (an athlete's cancel is not undone) and never rides with `auto` or
>   `reprocess`.
>
> Unchanged: what is sent to the vendor, the failed-state check,
> `classifyFailure()`, the attempt ceiling, the duplicate, blob and metadata
> checks, `reserveQuota()` as the only authority, and the athlete's route.
> A match Verified by Advantage is refused with the athlete route's sentence.
> Not covered: a job the admin console created (`created_by` is the
> administrator) is priced as its automatic retry is — a team one is refused
> unless that administrator is a member of the program, a personal one bills
> the administrator, uncapped. `tests/admin-resubmit.spec.ts` pins all of it.

> **An exception recorded after the fact, 2026-11-28: the skipped-cut event,
> from #852, extended by #867.** #852 merged without this entry; the owner asked
> for it to be added in session on 2026-11-28. One frozen file changed, in #852:
>
> - `submit-match-video.ts` — where the cut is skipped, its `console.info` moved
>   into `reportTrimSkip()` (`src/lib/video/trim-telemetry.ts`), which also sends
>   PostHog `video_cut_skipped`: the reason, `failure_cause` (a closed list of
>   slugs), match and job ids, file size, and each track Mediabunny would have
>   dropped (kind, `codec`, `codec_id`, Mediabunny's reason). The attachment
>   flow, which is not frozen, sends the same event when its cut is skipped or
>   `prepare` throws.
>
> Never a file name or error text. Properties are copied field by field,
> `trimFailureCause()` reads an error's type and name but not its message, and
> `codec_id`, the one value that comes out of the file, passes `safeCodecId()`.
>
> Unchanged: the trim window written to the job row, what is uploaded, what is
> sent to the vendor, and what is billed. A send that throws is swallowed.

> **An exception recorded after the fact, 2026-11-29: the 2027 plan windows,
> from `97ac024c`, `1aaeec12`, `15a7837f` and the pre-release fixes.** The
> stage merged without this entry; the rules are the owner's decisions in
> `docs/plans/2027-pricing.md`. From January 1, 2027 (and earlier for a player
> already on a paid plan) the video hours a workspace draws are its plan's,
> over a window, not a calendar month. Two frozen files changed:
>
> - `quota.ts` — the cap and the rows it counts both come from `allowanceFor()`
>   (`allowance.ts`); `reserveQuota()` and `peekQuota()` call the month-keyed
>   RPCs before the switch and the window-keyed ones after it
>   (`reserve_plan_personal_quota`, `reserve_plan_program_quota`,
>   `20261126070000_plans_2027_allowances.sql`). A failed renewal's window
>   holds no plan hours.
> - `resubmit-job.ts` — `resolveAutoRetryWorkspace()` re-reads what the window
>   hangs off, so a retry draws what a fresh submission would: for a player
>   `users.plan` and `readPlanWindow()` (the period, its two dates and
>   `plan_status`); for a team `readProgramPlanRef()` and the pilot columns
>   `pilot_ends_on` / `pilot_ended_at`. A read that fails is no plan and no
>   pilot: fewer hours, never more.
>
> A monthly subscriber's window is the subscription's own period
> (`plan_period_start` to `plan_period_end`); a yearly one's steps by month.
> Every builder of a personal billing workspace must carry all four fields, or
> its meter and the reservation count different rows.
>
> Unchanged: what is sent to the vendor, the five vendor fields, the trim
> invariants, the failed-state, duplicate, blob and metadata checks, and
> `reserveQuota()` as the only authority. `tests/video-allowance.spec.ts` and
> `tests/plan-fields.spec.ts` pin the windows and the reads.

> **A reviewed exception, 2026-12-23: a school pilot's own hours.** Asked for
> by the owner in session. From January 1, 2027 a running team pilot's monthly
> cap is `program_pilot_hours` for that team (1 to 75; no row is 75), set in
> Admin › Pilots (`20261224044207_school_pilot_hours.sql`). Frozen files:
>
> - `allowance.ts` — `allowanceFor()`'s pilot branch reads it, never above the
>   standard figure, so the meter and the reservation agree.
> - `resubmit-job.ts` — an automatic retry reads it with the pilot columns.
> - `quota.ts`, `hours-left-server.ts` — the header's figure also says whether
>   the free match is unused. Display only.
>
> Unchanged: what is sent to the vendor, how much is billed, the reservation
> functions, plans, player pilots and every hour before January 1.
> `tests/school-pilot-hours.spec.ts` pins it.

> **A reviewed exception, 2026-12-26: a retry does not spend a check bought for
> another match, with one gap below.** A paid-hours bug the owner asked to have
> fixed in session.
> Frozen files:
>
> - `resubmit-job.ts` — `retryVerify()` decides what a retry tells the
>   reservation: a parent sent to be verified is retried verified, as before;
>   any other parent on the Player plan is retried as AI (`false`, not null)
>   unless a paid verified match is waiting. A failed read leaves it null.
>   Null leaves the choice to `reserve_plan_personal_quota`, so a Player who
>   also holds an unspent check can still have it spent. Closing that needs a
>   migration.
> - `quota.ts` — `hasPaidMatch()` can be asked for one kind of paid match.
>
> Unchanged: `reserveQuota()` as the only authority, every other plan and
> every team, and what is sent to the vendor. `tests/retry-verify.spec.ts`
> pins it.

> **A reviewed exception, approved by the owner on 2026-12-25: a page skips
> the vendor catch-up when no job is in flight.** One function added to a
> frozen file, `matchJobsNeedReconcile()` in `reconcile.ts`: a single
> service-role read that answers whether any job of the page's matches is
> waiting on the vendor, or completed with its results never delivered.
> `loadCurrentMatchAnalysis()` (`src/lib/data/match-analysis-current-server.ts`)
> asks it beside the stored read, and runs `reconcileBeforePageRead` only on a
> yes. A read that fails counts as yes.
>
> Unchanged: the poll, the queue refresh, the results sweep and everything they
> write. On a yes a page does exactly what it did before.
>
> **Keep the check as wide as what it stands in for.** Its filter is a hand
> copy of `POLLABLE_STATUSES` and of the results sweep's own filter. Widen
> either and not the check, and a stuck match stays on "Stats pending" because
> no page read starts the catch-up. `tests/match-analysis-current.spec.ts`
> stubs the check, so no test catches that drift: change them together.

**Never invent vendor behaviour.** If the API docs do not say it, ask. The
payload carries a live credential to an athlete's video; a guess is not free.

**Customer-facing strings never name SplitStep.** Internally `splitstep`; in any
user-visible string the provider is **"Advantage Intelligence"**.

---

## 3. Touch carefully — the seams

These are UI files, so a revamp will rewrite them. Each carries an invariant
that is not obvious from reading the component.

### 3.1 The upload wizard — `components/dashboard/matches/new-match-wizard/`

**Five fields are required by the vendor and validated in
`lib/services/splitstep/job-request.ts`.** Drop one, or make it optional, and
submission returns 422 with a field list:

- both player names
- at least one non-zero set score
- `initialTopPlayerIsPlayer1` — which end you were on at video start
- `fixedCamera` — did the camera stay put
- `adScoring` — ad or no-ad

They are typed `boolean | null | undefined` on purpose. **Do not "simplify" them
to `boolean` with a default.** A null coerced to `false` is a wrong answer that
looks like a real one — see §4.

> **A reviewed exception, added 2026-09-29: college workspaces pre-select
> No-Ad.** In a team workspace whose program is `org_type = 'college'`, the
> wizard opens with `adScoring: false` (and `playOnLets: true`) —
> `workspaceFormatDefaults()` in `new-match-wizard/types.ts`. College duals and
> tournaments are played no-ad, so the default is the known format, not a
> coerced null; the type stays optional and every other workspace still opens
> unanswered. It covers event lines too: a line that declares no scoring seeds
> No-Ad when it is opened or swapped to, and every college line (not only duals
> and tournaments) seeds Play on.
>
> Where it does not reach: an event that declares its scoring owns it, a
> SwingVision export's scoring replaces it, and the admin console never gets
> it. The localStorage copy of the form — written by the autosave and by Save
> draft — is tagged with its workspace and carries its Scoring/Lets only back
> into that workspace (`loadFormDataFromStorage`); a copy saved before the tag
> existed loses them once. The `match_drafts` row carries no such tag: its
> workspace binding is `program_id` (`draftBelongsToWorkspace()`). An in-place
> switch with nothing stored resets both answers to the new workspace's
> defaults.
>
> Consequences of the same choice: a draft saved without a Scoring answer
> resumes as No-Ad in a college workspace, and switching into one in place
> replaces an Ad answer given in another workspace. The cost, accepted: an
> ad-scored match filed in a college workspace (an exhibition) goes to the
> vendor as `Ad:false` unless the coach changes the field, and its pressure
> flags come out wrong (§2's 2026-09-28 ad-scoring note) — attribution is
> unaffected.

> **An exception, added 2026-11-10: a teammate opponent takes seat two.** Every
> opponent's identity goes to `matches.opponent_player_id` and `player2_id`
> stays null, because `player2_id` is an arm of the `matches` SELECT policy
> (migration `20260823090000`): an opponent's id there hands a rival the match
> and both players' statistics the day they claim the profile. The one
> opponent written to both is a **teammate** — picked from the Teammates
> section of the opponent menu, a practice set between two players of the
> program the match is filed under. `opponent_player_id` takes their
> `program_players` id and `player2_id` the id their own matches carry
> (`program_roster_full.player_id`).
>
> Why it is safe: a teammate is a program member, and the program arm of the
> same policy already shows them the match — `player2_id` adds their seat, not
> access. Why it is needed: every seat reader (`playerSeat` / `viewerSide` /
> `youSeat`, `ask.my_side()`, the roster readers) keys on `player2_id` and
> none reads `opponent_player_id`, so this is what puts the practice on the
> teammate's own profile with the report turned to their side. No migration
> and no policy change. Accepted with it: the teammate keeps read access to
> that match after leaving the program.
>
> What holds it in: `teammateSeat()` (`new-match-wizard/teammates.ts`) is the
> only source of the id, and it re-reads the live roster at save — the form's
> remembered id is never written as it stands. A teammate the roster no longer
> lists, or one who is the match's subject, saves as a typed name with both
> columns null. A roster row with no `program_players` row (the RPC's safety
> arm, whose id is a login) takes the seat but leaves `opponent_player_id`
> null, since that column's foreign key would refuse it and fail the upload.
> Only a team workspace's insert writes it: the fill of an existing line's
> match never touches `player2_id`.
>
> What it never touches: `player1_id`, both names, the score, the format and
> the camera answers are byte-for-byte what any other opponent saves
> (`tests/teammate-opponent-seat.spec.ts` pins that), and `points`, `shots`
> and `match_stats` stay keyed on the seat. A report is turned by seat at read
> time; nothing is re-attributed.

**The trim window is not cosmetic.** `videoStartSeconds`/`videoEndSeconds` become
`billable_seconds`, which is what the 2-hour monthly cap is charged against, and
the file that is uploaded: the browser cuts the video to that window before any
bytes move, and `submit-match-video.ts` rewrites the job row to `[0, cut length]`
**before** the terminal `uploaded` write, because auto-submit builds the vendor's
`StartTime`/`EndTime` from the row. When the file can't be cut, the original goes
up and the row keeps the window the wizard wrote. Removing the trim step means
every job bills — and stores — the full recording.

**The video check is never persisted** (2026-10-07). The trim window and both
camera answers (`VIDEO_CHECK_FIELDS` in `new-match-wizard/types.ts`) describe one
picked file, which survives neither localStorage nor a `match_drafts` row, so
they are stripped on write and on read. A stored copy could only be put back over
a live answer — which is how a resumed draft once reverted
`initialTopPlayerIsPlayer1` on a server re-render of the page.

**`useUploadMatchWizard.ts` invariants:**

- The `processing_jobs` insert must `.select("id").single()`, and every later
  write must key on that id. Keying on `match_id` touches every job a
  resubmitted match ever had.
- Upload progress is throttled to 0.1% steps. Do not write per chunk.
- Auto-submit fires after the terminal `status: 'uploaded'` write. **A submit
  failure must not mark the job failed** — the bytes are in Azure and `uploaded`
  is the one state a retry needs nothing re-uploaded from.

### 3.2 Analysis status — `lib/data/match-analysis.ts`

Shared by the matches list _and_ the match detail page, so both agree about one
row. It was consolidated here after they disagreed once.

**There are three predicates and they mean different things.** Collapsing them
reintroduces fixed bugs:

| Predicate        | Question                            | Drives                                              |
| ---------------- | ----------------------------------- | --------------------------------------------------- |
| `isInFlight`     | will this ever change?              | grouping, filtering, the match page's short-circuit |
| `isWorking`      | is something happening _right now_? | the animated sheen                                  |
| `isLiveUpdating` | is a DB update actually coming?     | Realtime subscriptions                              |

`queued` is working (counts, schedules and the admin chip treat it as live) but
`inFlightMark` still draws it as the still `wait` ring — the vendor has the job
and nothing is running for the player. Which mark to draw is `inFlightMark`'s
question, not `isWorking`'s.

`uploaded` is in-flight, not working (nothing to animate), but _is_ live-updating
(auto-submit fires in seconds). `processed` is in-flight, not working, and **not**
live-updating — subscribing on it held a WebSocket open forever per user.

**`resolveAnalysisStatus(status, derivation_version)` needs both columns.** The
vendor's `completed` means _their_ half is done. Until derivation runs, the UI
must show `processed` → **"Stats pending"**, not "Analyzed". Treating `completed`
as "show stats" renders a page of empty charts, which reads as "you hit no
serves".

### 3.3 The match detail short-circuit — `app/dashboard/matches/(detail)/[matchId]/page.tsx`

When `isInFlight(status) || isAnalysisFailed(status)`, the page renders hero +
summary + `AnalysisSteps` and **returns early**. Keep that gate. Every
stat section below it would draw zeroes.

`cancelled` (a job the player cancelled while it waited in the queue) takes the
same early return through `matchPageKind()`: nothing was analysed, and the
stepper's cancelled view is where "Send for analysis again" lives.

**Since 2026-09-28, the gate has exactly one exemption.** A failed status whose
recovery class (`classifyFailure()`, `src/lib/data/match-analysis.ts`) is
`stats_unavailable` — a derivation that deterministically refused the vendor's
data, e.g. points that resolved no winner — skips the short-circuit and
renders the page normally, with the Statistics view showing a
statistics-unavailable note instead of a stat section. Product decision,
2026-09-27: a deterministic derivation failure should not block a player from
seeing their own match — the score, details and any playable video are fine,
and nothing about the vendor data will change on a retry. Every other
in-flight or failed class, including the retryable ones, still returns early
exactly as before.

### 3.4 Match deletion — `app/api/matches/[matchId]/route.ts`

Storage keys live on `processing_jobs`, which **cascades away with the match**
(a match with a hand-label session is the one exception: the purge claim refuses
its deletion outright, and a label session outlives its job with `job_id` null).
All cleanup must run _before_ the row delete, and must cover all three:
`video_object_key`, `trimmed_object_key`, `results_object_key`. Missing one
strands multi-GB blobs that nothing can name. This has been the bug twice.

### 3.5 Safe to redesign freely

Layout, typography, spacing, card structure, charts, court visualisations,
copy, navigation, empty states, the progress track's appearance
(`analysis-progress-track.tsx`), and the wizard's step _presentation_ — as long
as §3.1's five fields still get collected.

~~`match-video-panel.tsx` and `use-video-upload.ts` are **dead**.~~ **Deleted**
on `claude/pilot-program-roadmap-724bdb`, once real playback existed to replace
them — a dead near-duplicate beside working code is how the wrong one gets
edited later.

---

## 4. The three inputs that silently corrupt everything

No downstream check can catch these. The page renders, the numbers look
plausible, and every statistic belongs to the wrong player.

1. **"Your end at video start"** is **camera-relative at the first frame** — is
   player 1 at the _top of the frame_ (far side from the camera). Not the deuce
   side, not who served first, not a compass direction. Ends change every odd
   game, so it describes the opening and nothing else.
2. **Set scores are reordered top-player-first** before sending. That ordering
   depends on #1 being right.
3. **Tiebreak sets send the GAME count.** A 7-6 set is `[7, 6]` — never the
   tiebreak points. The one exception is a match tiebreak played instead of a
   final set, stored as a 1-0 set: it sends its points (`[10, 8]`), never
   `[1, 0]` (`matchTiebreakPoints()` in `job-request.ts`).

If a redesign changes how these are asked, keep the _meaning_ identical and
re-read `job-request.ts`'s header comment first.

**Resolved for cut uploads (September 2026):** our field said "video start", but
the vendor analyses from `StartTime`, and ends may change between frame zero and a
trim point several games in. A cut upload's frame zero IS the start of the
selected window, so the answer must describe the window start — the trim step now
asks it that way. An upload that could not be cut still goes up whole with the
window as `StartTime`; the vendor's reading of that case remains unconfirmed.

**When #1 was answered wrong (November 2026).** The label console's "Entered at
upload" card switches the whole match: `switch_label_session_players()` flips
every server, winner, hitter and frozen seed of the session in one call and sets
`label_sessions.players_switched`. The job's `initial_top_player_is_player1` is
never rewritten, because it describes the results the labels were cut from. So
anything that reads the vendor's file beside those rows must be turned to match
(`switchTranscript`, for the marks and practice copies), and a resend sends the
other answer for that job alone (`readJobUploadState`): the new job carries it on
its own row, and turning it twice puts the players back. The report changes only
when the session is published. A camera or window corrected on the card is kept in
`label_sessions.upload_edits` for the next analysis; never write it to the job,
whose `start_time_seconds` is what every label is timed against.

**Scouting uploads (November 2026) have no roster seat.** A scouting match
(`matches.scouting`) is film of two opponent players, so neither seat is "you"
and `matches_scouting_shape` keeps `player1_id`, `player2_id` and
`event_entry_id` null, and `opponent_player_id` with them. Seat one is stored in
`scouted_player1_id` / `player1_program_id` / `player1_school`, seat two in
`scouted_player2_id` / `opponent_program_id` / `opponent_school`. Both ids are
rows of `scouted_players`, which the scouting team owns and only its owner,
coach and staff read (`20261129090000_scouted_players.sql`); the save records
one per named seat through `record_scouted_player` (`resolveScoutingSeats`),
and a refused or failed call saves that seat name-only, never fails the
upload. Every figure on an opponent's profile is the OPPONENT'S
(`opponentSides`, `opponent-profile-server.ts`): a film from the seat the
loader recorded (`TeamOpponent.scoutingSeats`; `scoutedSeat` where no list row
exists), and a meeting always from seat two, because `groupTeamOpponents` lists
a match only when the roster player is player one. A row that is neither throws
rather than guess, and no seat is ever derived from a name. In a personal workspace
(`personal-opponent-profile-server.ts`) the opponent's seat is the one across from
`viewerSide()`'s answer, seat one included, and a match with no seat for the viewer
is left out. The Record there is
theirs, 2–3 where the Opponents table prints the team's 3-2 or the viewer's. The court-end question (#1 above)
therefore names seat one's typed name, never "you" or a roster player; its meaning
is unchanged, so keep it camera-relative at the first frame. The trim step asks
it (`court-end-question.ts`, `TrimStepContent.tsx`): "Jake at the
start", or "Player 1 at the start" before a name exists, answered Top of frame
or Bottom of frame, with a hint that Player 1 is the first player named on the
next step. Renaming a seat that was named when answered, or changing the subject kind, clears the
answer. A scouting SwingVision import has no trim step, so seat one must be the
export's player 1. An answer given while unnamed, whose names are then
typed into the opposite fields, cannot be detected; the details step reads it
back instead, as a "Top of frame" / "Bottom of frame" pill after each settled
name (`scoutingCourtEnds`), so never drop that pill or derive it from anything
but `initialTopPlayerIsPlayer1`. Scouting does not count toward setup progress
(confirmed 2026-11-28). The name-only seat when the opponent program manages
its own roster is closed: a scouted player is the scouting team's own row, so
that school's roster is never written and no longer refuses anything.

---

## 5. Open action items — none are UI

**Blocking a production launch**

- `SPLITSTEP_API_KEY` is set on Vercel **Preview only**. Production submissions
  will 503 until it is added there.

**Ask the vendor** (contact: Christian; endpoint `https://splitstep.ngrok.io/jobs`)

- Echo `MatchID` on webhooks. Their payload carries `job_id` and `video_id` but
  not `MatchID`, which is why deliveries that beat our id write had to be adopted
  after the fact (`adopt-deliveries.ts`). Echoing it makes the race impossible.
- What does `player_detection_score: 0.549` indicate? It was the weakest of five
  quality scores on the first job, and player attribution is exactly what Phase 2
  depends on.
- ~~Confirm the max video size.~~ Settled 2026-12-05: the limit is now 16 GB, and
  `MAX_VIDEO_SIZE_BYTES` is 16e9 − 1.
- Is a lost delivery recoverable? `GET /jobs/{job_id}` returns status but not
  `strokes_url`/`trimmed_video_url`, so it does not get the results back.
- Is dead-time removal or an annotated render available at all? `trimmed_video_url`
  returns our submitted window re-encoded and nothing else. If a rally-only cut or
  an overlay render exists behind a flag we are not setting, that changes what the
  video surface can offer — and whether keeping their copy over ours is worth it.

**Code, non-UI**

- **Promote the five quality scores to columns.** `homography`, `ball_detection`,
  `bounce_detection`, `player_detection`, `stroke_detection` arrive on every
  completion and sit unqueryable in `raw_webhook_payload`. `camera-check.ts` reads
  `player_detection` off the signed delivery instead, because the uploader can
  write this column, to fail a match filmed from an unusable angle.
- **Wire `GET {BASE_URL}/jobs/{job_id}`.** Three separate moments have wanted it:
  recovering a lost delivery, replacing the `vendor_first_downloaded_at` signal
  the Azure move killed, and answering "has it started yet".
- ~~**Revisit the source-video delete now that "trimmed" is understood.**~~
  **Done, September 2026:** the source is kept, cut to the selected window before
  upload, and the vendor's copy is no longer downloaded (§1). The
  `trimmedCopyStatus()` bug that sat here went with the copy.
- ~~**The untrimmed cost warning keys off the handles, not the cost.**~~
  **Done, 2026-09-19:** the wizard now gates on remaining allowance instead —
  `quotaRefusal()` (`new-match-wizard/validation.ts`) refuses Advantage
  Intelligence at step 1 when this month's allowance is entirely gone
  (`providerQuotaRefusal`, asked with `neededSeconds: 0`), and re-asks the
  trimmed window's real cost on Continue at the trim step and again in
  `handleCreateMatch`, using the same `billableSeconds()` figure
  `createProcessingJob` is handed. Continue stays clickable — the refusal is
  raised on click, not by disabling the button — and `handleTrimChange` clears
  it as soon as the window moves. The footer meter (`FooterMeter.tsx`) turns
  the pending segment and readout `--error` and prints "Over by x h" once the
  selection exceeds what is left. All of it is advisory: `reserveQuota()` at
  `/api/splitstep/jobs` is still the only refusal that spends nothing by
  accident, and `/api/splitstep/upload-url` now backs it with a read-only
  `peekQuota()` 429 before the SAS is minted (§2). One known gap: the
  trim-step refusal is set on `error` but that state is currently rendered
  only on the match-details step (`DetailsStepContent.tsx`), so an
  over-allowance click on trim's Continue does not yet show a visible message
  there — tracked as a follow-up, not fixed by this change.
- **Land `plan-role-split`.** Migration `20260806144035` is applied in
  production — `users.plan` exists, is backfilled, and is trigger-protected — but
  no deployed code reads it. Stripe and the subscription page still use
  `users.role`. They agree with each other so payments work; it is drift, not an
  outage. That branch is the missing code half.
- ~~**Phase 4, retire R2.**~~ **Done.** `workers/video-access/`, both R2 edge
  functions and the `R2_*` env block are deleted; Azure had carried a full match
  end to end, which was the condition for removing them. This closes the cheap
  path to moving trimmed videos back to R2 for zero-egress playback — that is now
  a build rather than a revival, and at pilot volume the egress bill does not
  justify one (`video-pipeline-overview.md` §11). Undeploying the two edge
  functions, the Worker and the bucket is an ops step, not a code one.
- **Ten older migrations carry no applied version stamp.** Verify before trusting
  `supabase db push`.

**Gated, not forgotten**

- **Phase 2 derivation** — blocked on vendor questions Q8/Q9/Q13. This is what
  makes "Stats pending" resolve into real numbers. A real 596-stroke / 114-rally
  payload now exists as an input.
- ~~**Playback.**~~ **Shipped** on `claude/pilot-program-roadmap-724bdb` —
  `mintPlaybackSas()` (read-only, 30 minutes) plus `MatchVideoCard` on the match
  page, streamed direct from Azure because proxying breaks range requests. The
  R2 question it raised is now live rather than hypothetical: egress is $0 there
  against Azure's ~$0.087/GB, and video is being served. That branch merged to
  `main` in PR #131; its handoff doc is retired, with the leftovers folded into
  `video-pipeline-overview.md` §10 and `email-system.md` §8.

---

## 6. Corrections to `ux-overhaul-brief.md`

That brief is dated 2026-08-06 and is still the best statement of _what to
build_. Four of its "broken" items are now fixed — do not action them:

- §2.2 #1 "`getMatchAnalysis` is a mock" — **fixed.** `match-analysis-server.ts`
  reads real `processing_jobs` rows.
- §2.2 #3 "CLAUDE.md describes a deleted app" — **fixed** in `60204fd`, along
  with the unreachable breadcrumb code.
- §2.2 #5 "⌘U documented as global / help says modal" — **fixed** in the same
  commit.
- §2.2 #2 the role collision — **half fixed.** The migration is applied; the code
  is on `plan-role-split` (see §5).

Also stale in its constraints table: it describes a Cloudflare Worker download
log as the "processing started" signal. R2 and the Worker are retired; source
video is in Azure Blob and that signal no longer exists.

---

## 7. Verification you can run

```bash
npx tsc --noEmit && npm run build && npm run lint   # expect 43 pre-existing warnings, 0 errors
npx tsx scripts/splitstep-webhook-test.ts --url https://www.advantage-analytics.dev
npx tsx scripts/cleanup-orphan-storage.ts           # dry run, deletes nothing
```

The webhook suite needs `SPLITSTEP_WEBHOOK_SECRET` in `.env.local` to match the
value in Vercel, or every signed delivery returns 401 — that is a local key
mismatch, not a broken deployment.

**Uploading from a port other than 3000 fails until Azure knows about it.** The
browser PUTs blocks straight to Blob Storage, so the storage account's CORS rule
is what decides which origins may upload. The rule on `advantagedashboardca` (Canada
East, the account since 2026-09-03; `advantagedashboard` in West US 2 is the retired
predecessor, kept until its in-flight jobs finish) lists the two deployed hosts plus
`http://localhost:3000` and `http://localhost:3101` — a worktree on any other port gets
`Network error uploading to Azure`, the job is marked failed, and nothing about the app
is wrong. Add the origin rather than replacing the rule; the same rule serves production:

```ts
const props = await svc.getProperties(); // @azure/storage-blob
props.cors[0].allowedOrigins += ",http://localhost:<port>";
await svc.setProperties(props);
```

To check a job end to end:

```sql
select status, derivation_version, external_job_id,
       results_object_key, trimmed_object_key,
       jsonb_array_length(raw_webhook_payload) as payloads
from processing_jobs order by created_at desc limit 3;
```

A healthy completed job: `status = completed`, `derivation_version` null (so the
UI says "Stats pending"), both object keys set.
