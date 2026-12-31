# SplitStep — open questions and Phase 2 gate status

Supersedes §5 of `docs/splitstep-integration-spec.md`. Question numbers are kept
so existing `TODO(splitstep-qN)` comments in the code stay valid.

Everything below is measured against three real full-match results payloads:

| Payload                                                     | Strokes | Rallies | Quality grade |
| ----------------------------------------------------------- | ------- | ------- | ------------- |
| `tests/fixtures/splitstep/clean-match.json`                 | 1,076   | 156     | medium        |
| `tests/fixtures/splitstep/degraded-match.json`              | 1,130   | 168     | low           |
| job `2a11168d`, match `2a312682` (Supabase `match-results`) | 596     | 114     | low           |

Reproduce the first two with `npx playwright test tests/splitstep-derivation.spec.ts`.
Throughout, "clean" is the first fixture and "degraded" the second.

This repository is public, so nothing here identifies a player. The two
committed fixtures have had their `pred_player_id` and `video_id` values
replaced with `Player A` / `Player B` and neutral video ids; every number is
untouched. The third payload is **not committed** at all — it is a live customer
match. Pull it from Supabase Storage when you need it.

When quoting these matches to the vendor, use the real `video_id` values from
the job records rather than the fixture names — the vendor indexes by their own
ids.

---

## 1. Gate status

|                                                                    | Status                                                                                                                  |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Real full-match JSON available                                     | ✅ three of them                                                                                                        |
| Q1 — are faulted serves emitted?                                   | ✅ **answered from data: yes**                                                                                          |
| Q3 — does stroke numbering restart per rally, and do faults count? | ✅ **answered from data: yes to both**                                                                                  |
| Q13 — can point winners be derived?                                | ✅ **answered from data: yes, from the score stream**                                                                   |
| Q2 — how are lets handled?                                         | ❌ still open                                                                                                           |
| Q4 — webhook authentication                                        | ✅ **answered by email: `x-hmac-signature`**                                                                            |
| Q5 — status endpoint                                               | ✅ **answered: `GET /jobs/{job_id}`**                                                                                   |
| Q6 — queue priority                                                | ✅ `Queue` field, December 2026                                                                                         |
| Q7 — stable error codes                                            | ✅ **answered by the September 2026 API**                                                                               |
| Q8–Q12                                                             | ❌ open (Q11 partly covered by detection scores)                                                                        |
| Q14 — frame-rate floor                                             | 🟡 **partly answered 2026-09-28: gate is 25 fps; our floor 29.5 since 2026-09-29, steady 25 accepted since 2026-12-21** |
| Q15 — points with no resolvable winner                             | ❌ new, open                                                                                                            |

**The gate has substantially lifted.** The third payload settled the question
that mattered most: its match has a known true final score (6-4, 6-4), and
folding the vendor's own score stream forward reproduces it **exactly** — 20
games, 12–8, both sets ending 5-4 with the server holding. Point-winner coverage
from the score stream is 99%, 99% and 94% across the three matches.

So `points.won_by_player1` is derivable and independently checkable. What
remains blocked is `points.result_type` — the winner / forced error / unforced
error classification — which needs stroke-level outcome and attribution that the
payload does not carry. See §5.

---

## 2. Answered from the data

### Q1 — Are faulted serves emitted as strokes? **Yes.**

47/156 and 55/168 rallies contain two `serve` strokes, separated by 7–45 s
(median 11.5 s and 13.1 s) — a fault followed by a second serve. First-vs-second
by ordinal within the rally is therefore sound, and maps directly onto our
`shots.shot_type` values `'First Serve'` and `'Second Serve'`.

Neither fixture contains a rally with more than two serves.

### Q3 — Stroke numbering. **Restarts per rally; faults are counted.**

`pred_rally_stroke_number` is exactly 1..n in every rally of both fixtures, with
no gaps or repeats, and the two serves of a faulted point occupy positions 1 and 2. Rally ids are contiguous. Every rally opens on a serve except one — rally 0 of
the degraded fixture, which is warm-up play before the match and also carries the
`"nan-nan"` set score.

Rally segmentation is the most trustworthy thing in this payload.

---

## 3. Still open from the original spec

### Q2 — How are lets handled? Emitted, skipped, or `net_hit: true`?

Nothing in either fixture marks a let. Maximum serves per rally is 2, so either
no lets occurred across two full matches — unlikely — or they are silently
dropped. If a let _were_ emitted as an extra serve, our first/second split would
read it as a fault and understate first-serve percentage further.

### Q4 — Webhook authentication **Answered by email.**

The signature arrives in `x-hmac-signature`, since added to the vendor's
published docs; `src/app/api/webhooks/splitstep/route.ts` checks it first and
keeps a few other header names as a hedge. Rotation policy was not covered.

### Q5 — Status/polling endpoint, or any way to re-request results after the 7-day SAS expiry **Answered: `GET {BASE_URL}/jobs/{job_id}`.**

`src/lib/services/splitstep/reconcile.ts` polls it. `JOB_STALE` used to be
reported only there; the vendor's page (read 2026-10-10) now also delivers it by
webhook as a `job_failed`. Whether results can be re-requested after the 7-day
SAS expiry is still unconfirmed — which is why every file is archived on arrival
(`vendor-archive.ts`).

### Q6 — Queue-priority parameter **Answered December 2026.**

The job request takes `Queue`: `standard`, `priority` or `express`. We send
`standard` on every job (`job-request.ts`); `processing_jobs.priority` is not
read for it.

### Q7 — Stable error codes instead of free-text `job_failed.message` **Answered by the September 2026 API.**

`job_failed` now carries `error.code`, `error.category`, `error.step` and a
user-facing `error.message`, e.g. `VIDEO_FRAME_RATE_TOO_LOW` /
`invalid_input` / `trimming_video`. They are stored on `processing_jobs`.

---

## 4. New questions

### Q8 — What does `in` mean on a serve, and is there a known bias near the service line? **Blocks all serve statistics.**

Two defensible readings of the same payload give first-serve percentages ~18 and
~26 points apart, and double-fault counts differing by 6–7×:

| Reading                                                                | Clean | Degraded |
| ---------------------------------------------------------------------- | ----- | -------- |
| First serve in — by rally structure (faulted ⇔ a second serve follows) | 69.9% | 67.1%    |
| First serve in — by the `in` flag                                      | 51.9% | 41.3%    |
| Double faults — rally ends on the second serve                         | 2     | 4        |
| Double faults — second serve flagged `in: false`                       | 14    | 26       |

The evidence that the flag is the unreliable half:

- 28 and 43 rallies contain a lone serve flagged `in: false` with **no second
  serve anywhere in the rally**. A genuine fault brings a second serve.
- Serves the flag calls out land a **median 0.69 m and 1.58 m past the service
  line** — a systematic long bias, not scatter.

So: is `in` service-box containment or court containment? Is the bias known?
Is there a per-serve confidence we can threshold on? `line_confidence` does not
serve — it floors at 0.500, caps at 0.900, and does not move when the data
degrades.

### Q8b — `net_hit` contradicts the vendor's own `height_at_net_m`

Sharper than Q8, and checkable inside a single record. Taking `net_hit: true`
strokes and reading their `height_at_net_m` (net is 0.914 m at centre, 1.07 m at
the posts):

| Payload  | `net_hit: true` | of those, height **above** the net | median height |
| -------- | --------------- | ---------------------------------- | ------------- |
| clean    | 66              | 5                                  | 0.66 m        |
| third    | 89              | 37                                 | 0.92 m        |
| degraded | 327             | **209**                            | 1.22 m        |

On the clean fixture the two fields agree — 0.66 m is genuinely into the net. On
the degraded one, 64% of balls flagged as hitting the net are simultaneously
reported as passing well over it.

This is why `net_hit` cannot be used as an error signal without per-file
calibration, and it is the most likely single fix on the vendor side.

### Q9 — How is advantage scoring represented? **Partly resolved.**

`pred_point_score` only ever takes the values `0`, `15`, `30`, `40`. There is no
`AD` rung, and every game reaching `40-40` records zero further points.

The third payload explains part of this: that match is genuinely **no-ad**
(`matches.format.ad_scoring = false`), so `40-40` as a deciding point is
_correct_ there, and its 20 games reconstruct perfectly.

What we still cannot confirm is behaviour on an **ad-scoring** match, because we
have no sample of one — we do not know the setting used for the other two
fixtures. So the question narrows to: is the `Ad` request parameter honoured, and
what does `pred_point_score` emit at advantage when it is true?

**Our-side finding, 2026-09-28 — not a vendor question.** Job `b74a1e04` (vendor
`f9faa057-e94f-4a65-a84c-62a2aca54b80`) was sent `Ad: false`, matching its
event's format (ITA All-American Tournament, no-ad), but its `matches.format`
row says `ad_scoring: true`. `persist-transcript.ts` reads ad scoring from
`matches.format`, not from what was sent, so our derivation folded a no-ad score
stream as if it were ad scoring — which strands the 40-40 deciding point with no
winner. The derivation should read `processing_jobs.ad_scoring` first.

### Q10 — Score orientation and string format

Both `pred_game_score` and `pred_set_score` appear to be written from the
**server's** perspective, so the string flips each time the server changes. We
can work with that, but it needs confirming rather than inferring.

Format is also not stable between the two payloads:

- clean emits `"0-0"`; degraded emits `"0.0-0.0"` and `"nan-nan"`
- tiebreak points are folded into `pred_point_score` (`1-6`, `5-1`, `4-1`) with
  no flag distinguishing them from game points
- the degraded fixture's 6-6 tiebreak fragments into five pseudo-games all
  labelled `6-6`, which is the sole cause of its failing game-transition check
  (28/33 valid; the clean fixture is 26/26)

Is the float formatting deliberate? Is there a tiebreak flag we are missing?

The vendor's page (2026-10-10) documents `point_score` as "server's perspective",
which matches what we see for points; it says nothing about game and set scores or
a tiebreak flag, so those remain open.

### Q11 — Per-job quality or calibration signal

The two fixtures differ enormously and nothing in either payload says so:

| Check                                                                   | Clean | Degraded  |
| ----------------------------------------------------------------------- | ----- | --------- |
| Unusable bounce coordinates                                             | 4.3%  | **22.7%** |
| Unusable player positions                                               | 0.5%  | **15.8%** |
| Serves flagged `net_hit` that play continued past                       | 6.4%  | **39.6%** |
| Consecutive strokes credited to the same player (impossible in singles) | 0.7%  | **4.6%**  |

"Unusable" means the sentinel `-9999`, or a coordinate outside the ITF playing
enclosure (baseline + 6.40 m run-off, sideline + 3.66 m). The degraded fixture
contains bounce coordinates up to `bounce_y_m: 371.7`.

Is there a per-job confidence, a calibration-failure flag, or a "camera not
fixed" signal we can read? We have had to build our own scorer
(`src/lib/services/splitstep/derivation/quality.ts`) and would rather use yours.

### Q12 — Are missed detections flagged?

When the model does not detect a stroke that happened, is anything emitted, or
is the stroke simply absent? This determines whether a rally that ends
unexpectedly means "the point ended" or "we lost the ball".

### Q13 — Is a rally-outcome field on the roadmap? **Reframed — the winner is solved, the outcome type is not.**

**Resolved from data: point winners are derivable, and the score stream is the
signal to trust.** The third payload's match has a known true score (6-4, 6-4).
Folding the vendor's score stream forward reproduces it exactly: 20 games, 12–8,
both sets ending 5-4 with the server holding.

Coverage and cross-check, over point-to-point transitions:

|                                           | Clean         | Degraded      | Third         |
| ----------------------------------------- | ------------- | ------------- | ------------- |
| Winner derivable from the score stream    | 153/155 (99%) | 157/167 (94%) | 112/113 (99%) |
| Last-stroke `in` heuristic agrees with it | 86%           | **43%**       | 90%           |

The earlier reading of this table was wrong in two ways, both worth recording so
they are not repeated. Game boundaries are _not_ a blind spot — the winner comes
from the game-score delta once the server-perspective flip is handled. And the
two signals are not symmetric: with ground truth now available on one match, the
score stream is right and the last-stroke heuristic is the unreliable one, its
disagreement tracking stroke-tracking quality almost exactly.

**What is still missing is the outcome _type_.** Whether a point ended in a
winner, a forced error or an unforced error is not recoverable: there is no
signal for whether a returner reached a ball, which also makes Ace and Service
Winner indistinguishable. A `rally_end_reason` (`winner` / `out` / `net`), or
anything marking that a player attempted and missed a shot, would unblock the
remaining half.

### Q14 — How is the frame-rate floor measured? **Partly answered 2026-09-28 — vendor gate 25; 29.97 recommended. Our floor lowered to 29.5 on 2026-09-29.**

A file whose own metadata reports **29.94 fps** was rejected with
`VIDEO_FRAME_RATE_TOO_LOW` at step `trimming_video`, detail `video is 29.80 fps`,
message "The video must be at least 29.9 fps." (vendor `job_id`
`e42ec057-4afc-4f68-9975-3da46c5d0e83`, `video_id`
`1e7f4043-fa4e-4740-89f6-65f09050ab5a`, 2026-09-28). The file was sent
untouched: the selected window was the whole clip, so our remux was skipped.

So the number the vendor measures is not the number the container declares, and
our upload check cannot predict the verdict. Our check samples a few frames in
the browser and treats anything near 29.97 as passing (see the header of
`src/lib/services/upload/validators/splitstep-validator.ts`, which also records
that the vendor guide says both "29.97 fps accepted" and "rejected below 29.9").

Ask:

1. How is the rate in the error computed — decoded frames over the video
   stream's duration, over the container's duration, the stream's declared
   average, or something else? Is it measured on the whole file or on the
   requested `start_time`–`end_time` window?
2. Is the 29.9 floor applied to that computed value? Is variable-frame-rate
   footage (common from phones, and what a 29.94 average usually indicates)
   rejected by design, or only when its average falls below 29.9?
3. Is a job rejected at this step billed? Ours reserved 5,306 seconds and
   released the reservation on failure; we need to know whether the vendor
   invoices it.

Decided 2026-09-27, before an answer: the upload wizard **refuses** a file
whose whole-track container average is under 29.97 (`MIN_CONTAINER_AVERAGE_FPS`),
following the API docs' "29.97 fps (NTSC) and higher is accepted" — the band
below that is not promised, and this file shows the vendor measures lower than
the container. A failure with `error_category = 'invalid_input'` is not offered
a retry, since resubmitting the same file fails the same way.

**Answer (Christian, SplitStep, 2026-09-28).** Asked by email with both jobs
above plus the accepted one (`job_id` `f9faa057-e94f-4a65-a84c-62a2aca54b80`,
`video_id` `599b8159-b143-44b2-b127-ce5588cc7d54`, container 29.95 fps,
analyzed). The email asked two things: how the rate is calculated, and whether
we should match our gate to it or keep 29.97. Reply, paraphrased: they have
**lowered their internal threshold to 25 fps** so small differences in detected
frame rate don't cause errors, but in practice we should **only send 29.97 fps
or higher**, to get the best results and to avoid possibly being gated out.

What that settles and what it does not:

- **Question 2 — settled in practice.** Their hard gate is now 25 fps (the error
  table's "below 29.9" is out of date). Variable-frame-rate footage above 25 is
  not rejected, but 29.97 is the rate they stand behind.
- **Question 1 — not answered.** How they compute the rate is still unknown; with
  the gate at 25 it no longer decides whether a ~29.9 file is accepted.
- **Question 3 (billing) — not asked** in the email; still open.

**Decision, 2026-09-28:** keep refusing below 29.97 (`MIN_CONTAINER_AVERAGE_FPS`).
It is the vendor's own recommendation, and the one sub-29.97 file they accepted
(29.95, above) was analyzed but lost five point winners and published nothing.
If users are blocked on footage they need, the fallback is to refuse below 25
and warn between 25 and 29.97.

**Decision revised, 2026-09-29: refuse below 29.5, warn from 29.5 up to 29.97.**
`MIN_CONTAINER_AVERAGE_FPS` is now 29.5 and a new
`RECOMMENDED_CONTAINER_AVERAGE_FPS` (29.97) marks the band that uploads with one
warning. Two things changed since the day before:

- The "published nothing" claim above is stale. Both sub-29.97 jobs — `b74a1e04`
  (29.95, 134 points) and `45ff4bd7` (29.94, 101 points) — are `completed` on
  derivation `0.6.0-unreconciled` and published; their low grades come from
  score-fold mismatches and net-hit flags, the same checks constant-30 footage
  trips, not from anything the frame rate explains.
- A tournament's worth of phone recordings was being refused. Four
  full-length files measured with ffprobe on 2026-09-29 carry encoded rates of
  29.97, 29.92, 30 and 59.94 but average 29.78, 29.80, 29.94 and 29.74 over
  the whole track — a dropped frame every few seconds. That is ordinary phone
  footage, not an edge case, and the vendor's own 29.9 line (first tried that
  morning) still refused three of the four.

29.5 is the middle of the two numbers the vendor has given (29.9 in its docs,
25 as its gate). It admits footage that lost up to about 1.6% of its frames
and still refuses a genuinely variable-rate file. The 25 fallback was not
taken outright: between 25 and 29.5 there is no analysed file to point to. An
env-variable or per-account override was considered and rejected — the check
runs in the browser, so an override would ship to everyone anyway.

Same day, second finding: with the floor at 29.5 a 29.94 file was still
refused — by the _other_ gate, the browser's ~20-frame sample played from the
start of the file, which read 29.2 (one dropped frame in twenty). Twenty frames
are not a frame rate. The validator now lets the whole-track average decide
whenever it is known and falls back to the sample only when the container
could not be read (non-MP4/MOV, or the read timed out).

**Decision, 2026-12-21: accept a steady 25 fps recording, with a warning.**
Tournament and event streams are 25 fps and have no better original. Measured
in December 2026 on UTR PTT footage:

- Videos `d965281a`, `694b0f69` and `429a6bb9` completed, with quality checks
  in the same range as recent 30 fps matches.
- Video `4b0cb000` was refused at `trimming_video`: "The video must be at least
  25.0 fps", detail "video is 25.00 fps". (The recording is exactly 25.000 fps;
  the copy we sent was not. See the correction below.)

The wizard therefore accepts 25 fps (`STEADY_LOW_VIDEO_FPS`) and says it may
still be rejected and that the hours come back. An average under 25 (24.99) is
refused with "export at a constant 25 fps", and anything uneven between 25 and
29.5 is still refused as variable. The 29.5 to 29.97 band is accepted with a
grey notice instead of a yellow warning. Still open with the vendor: whether the
gate can allow 24.9, and whether a job refused as invalid input is billed.

**Correction, 2026-12-22: the 25 fps refusals were right, and our cut caused
one.** Measured on the files the vendor received, ten steady 25 fps uploads
split cleanly: the eight it completed average exactly 25, and the two it
refused (`4b0cb000`, `09da95e7`) are one frame short, 24.9998 fps, with the
hole just before the last frame. H.264 stores frames out of display order, and
the upload's copy-only cut could keep a group's last frame while dropping the
one before it. `4b0cb000`'s original has every frame, so our cut lost it;
`09da95e7` was written by another tool and looks uploaded as picked.
`src/lib/video/cut-end.ts` now ends a cut between groups, and copies a 25 fps
file without its last few frames when it arrives with the hole. On the
`4b0cb000` original, 15 of 40 end points lost a frame before and none after.

### Q15 — Why do some points resolve no winner? **New, 2026-09-28.**

Both sub-29.97 fps matches returned score streams with points we cannot give a
winner to, although detection scores were strong:

| Vendor `job_id`                        | Container fps | Unresolved points | Game transitions valid |
| -------------------------------------- | ------------- | ----------------- | ---------------------- |
| `f9faa057-e94f-4a65-a84c-62a2aca54b80` | 29.95         | 5 of 134          | 23 of 28               |
| `e42ec057-4afc-4f68-9975-3da46c5d0e83` | 29.94         | 4 of 101          | 18 of 18               |

The first is partly our own bug (Q9's finding) and should be re-derived before
asking. The second was reprocessed by the vendor on 2026-09-28 after its gate
dropped to 25, and has no ad-scoring mismatch. Its game-score transitions are
all clean, so its four lost points sit inside games: the point score failed to
change between rallies, not the game boundary.

Ask: does variable-frame-rate footage degrade the score stream (missed
bounces at rally end, for example), and is there anything in the payload that
marks a point whose score update the model was unsure of?

---

## 5. What can and cannot be written to the database

`points.won_by_player1` is `NOT NULL` and `shots.point_id` is `NOT NULL`, so
nothing persists without a winner for **every** point. Q13 now supplies one, so
this is no longer the hard blocker it first appeared to be:

- **Writable** — `won_by_player1`, `server_is_player1`, point/game/set numbering
  and scores, `rally_length`, `video_time`, `duration`, and the whole `shots`
  row apart from outcome. Fold the score stream, then validate against
  `matches.score` per spec §4.4 and refuse to write on mismatch.
- **Not writable yet** — `result_type`. It is nullable, and 410 production rows
  already carry NULL, so leaving it unset is an established state rather than a
  new one. Ace, Service Winner, and the forced/unforced split all depend on
  Q13's second half.

Until that lands, `src/lib/services/splitstep/derivation/` stays a pure
read-only library: it parses, groups, brackets, and grades, and writes nothing.
Turning on the write path is a deliberate next step, not an oversight — it needs
the reconciliation gate built first, so that a match whose fold does not match
the user's entered score is refused rather than published.

**Sentinel handling is non-negotiable**, and `parse.ts` is the only place it
happens. `-9999.0` (float), `-9999` (int) and `"None"` (string) become NULL at
the boundary, before anything else touches the data — a single `-9999` reaching
`AVG(speed)` corrupts a match's statistics without erroring, without looking
wrong on screen, and without appearing in any log. The same layer nulls
coordinates outside the ITF playing enclosure, which the spec does not mention
and which affects 22.7% of one fixture.

(This rule previously lived in `docs/splitstep-handoff.md`, removed in the docs
consolidation. It is restated here because it is a standing constraint on the
code, not a status note.)

Break/set/match-point flags fold out of the point winners for free, so they
arrive with the write path. The `calculate_match_stats` call waits on
`result_type`, since most of what it computes is built on outcome types.

Also unreachable regardless of the vendor's answers on `in` and `net_hit`, and
worth flagging early:

- **Ace vs Service Winner.** An ace is a serve the returner never touched.
  Nothing says whether a stroke was attempted and missed — a missed swing is
  simply not emitted — so "no stroke followed the serve" covers aces, service
  winners, and detection failures alike. The fixtures yield 1 and 4 candidates
  against 67 aces and 486 service winners in our existing SwingVision data.
- **Forced vs Unforced Error.** No outcome label exists at all. Eight of the ten
  `points.result_type` values in production encode side _and_ outcome
  (`Forehand Unforced Error`, `Backhand Winner`, …). Side is available from
  `stroke_side`; outcome is not.

---

## 6. Agreed design for the point-winner engine

**The anchor is the user's entered final score.** `matches.score` is collected at
upload and is ground truth. The engine folds the vendor's score stream forward
and reconciles against it, and where the two cannot be made to agree the match is
refused rather than published.

The third payload is the evidence this works: its fold reproduces the entered
6-4, 6-4 exactly, which is spec §4.4's `derivation_confidence = 'high'` case
occurring naturally rather than being assumed.

One simplification against the original design. That design treated the vendor's
score deltas and the last stroke's `in`/`net_hit` as co-equal weighted evidence
to be constraint-solved. With ground truth in hand they are plainly not co-equal:
the score stream reproduces the true result, while the last-stroke heuristic
agrees with it only 43% of the time on the degraded payload. **So fold the score
stream and use the entered score as the check. Do not feed the last-stroke flags
into the winner decision at all** — they belong to `result_type`, which is a
different problem with a different failure mode.

A constraint solver is still the right shape for the case where the fold _misses_
the entered score, since that is where an assignment has to be searched for. It
is just not needed for the common case, which is a straight fold.

Implementation notes for whoever picks this up:

- Keep the winner/error classification a single isolated versioned module, per
  spec §4.3. Record the version in `processing_jobs.derivation_version`.
- Emit only `result_type` values already present in the live table.
- Gate on `processing_jobs.derivation_confidence` from
  `scoreQuality()` — a `low` match should not reach the stats layer at all.
