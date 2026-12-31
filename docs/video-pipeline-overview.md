# Video storage + the results webhook — what exists and how it fits together

Written for whoever picks this up next. Branch: `splitstep-integration`.

The provider is **"Advantage Intelligence"** in every user-visible string. `splitstep`
is internal naming only.

> Source video lives in **Azure Blob Storage**. It was Cloudflare R2 behind a Worker
> until the vendor confirmed they can only fetch from Azure; the R2 code was kept
> until a real job round-tripped, which it has, and was then deleted — Worker, both
> edge functions, env block and all. §3 keeps the reasoning, because the trade-offs
> it records still bind.

---

## 0. Status

Current state, kept current. Azure Blob has carried a full real match end to end. The
open items live in §10 and §11; everything before them describes what runs today.

---

## 1. The shape of it

Six links. A break anywhere stops the chain, so it is worth knowing which piece owns
which problem.

```
  browser
    │  1. pick + trim video, local validation (≥1080p, ≥30fps, singles),
    │     then cut the selected window out of the file in the browser —
    │     a remux, no re-encode (src/lib/video/trim.ts)
    ▼
  POST /api/splitstep/upload-url
    │  2. verifies the caller owns the match, mints a 6-hour `cw` SAS
    │     for exactly one blob name
    ▼
  browser → Azure direct        container: advantage-videos
    │  3. Put Block × N (8 MiB each) → Put Block List,
    │     then writes video_object_key on the job row
    ▼
  POST /api/splitstep/jobs      ← nothing calls this yet; see §10
    │  4. ownership → quota reservation → mint vendor SAS → submit → record
    ▼
  SplitStep
    │  5. GETs the blob directly from Azure with the read SAS.
    │     Their API accepts no other host.
    ▼
  POST /api/webhooks/splitstep
       6. verify HMAC → record every delivery → return 200
          → download results JSON in after() → store → grade → derive
          (the source blob is kept: it is the video the film room plays)
```

Steps 1–3 are the upload path. Steps 4–6 are submission, serving and results.

Note step 4: submission is still a **hand-run script** (`scripts/splitstep-submit.ts`).
The wizard stops at `status: 'uploaded'` and nothing in the app POSTs to
`/api/splitstep/jobs`. That is deliberate until one job has round-tripped — it means
you read the payload before anything is spent.

---

## 2. Two stores, two systems

| Artifact                                                       | Where                                                                                         | Why there                                                                                                               |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Uploaded video (cut to the selected window), 1–16 GB           | **Azure Blob** `advantage-videos`, `videos/…`                                                 | the only host the vendor's `VideoUrl` accepts (§3); kept and played                                                     |
| Vendor's trimmed video, 0.2–1.5 GB                             | **Azure Blob** `advantage-videos`, `trimmed/…`                                                | copied server-side again since 2026-10-10 (§2 note); the archive and the fallback, played only where no upload survives |
| Raw strokes JSON, ~1 MB                                        | **Supabase Storage** `match-results` (private)                                                | beside `match-data`, and next to the Edge Function that will read it                                                    |
| Per-frame players / trajectories JSON (Sept 2026 API), 2–80 MB | **Supabase Storage** `match-results`, `…/{job}.players.json.gz` / `…/{job}.trajectories.json` | players gzipped (the bucket caps an object at 50 MB); trajectories feed ball paths; a daily cron retries misses         |
| Webhook envelopes, ~1 KB                                       | Postgres `splitstep_webhook_deliveries`                                                       | needs to be transactional with the job row                                                                              |

The vendor hands their processed video back on `trimmed_video_url` beside `strokes_url`
(named `sas_url` until September 2026 — the parser accepts both, and the column is still
`processing_jobs.sas_url`). Two more urls arrived with that rename: `players_url` and
`trajectories_url` (nullable), per-frame tracking that lands beside the strokes file.

> **October 2026: we keep everything a completion links to.** The players file of a
> long match is 60–80 MB, over `match-results`' 50 MB object cap, so it was refused
> on 10 of 14 jobs; it is now gzipped (76 MB → 8 MB) and fetched beside derivation.
> The trimmed video is copied into `trimmed/…` again — not to play (our upload still
> wins, below) but to have it. Misses are retried daily by
> `/api/cron/archive-vendor-files` while the 7-day url lives
> (`src/lib/services/splitstep/vendor-archive.ts`). The vendor's own field list is in
> [`splitstep-api-reference.md`](splitstep-api-reference.md).

> **September 2026: we keep our own file and no longer copy theirs.** From 2026-08-13
> the webhook copied `trimmed_video_url` into `trimmed/…` and then deleted our source.
> Watching the first real match showed the vendor copy is a 2.2 Mbps re-encode **with no
> audio track** (only a video track in its `moov`), and the original was already gone.
> Now the wizard cuts the selected window out of the athlete's file in the browser with
> Mediabunny — a remux: same frames, same audio, same resolution and frame rate — and
> uploads that. The job goes to the vendor as `StartTime 0 / EndTime = cut length`, the
> webhook records `trimmed_video_url` for recovery by hand and downloads nothing, and
> nothing deletes the source. When a file can't be cut (unreadable container, a track
> that can't be copied into MP4, no private file system or quota) the original goes up
> with the selected window exactly as before. Playback prefers our upload and falls back
> to an older match's vendor copy (`src/lib/data/match-video-choice.ts`).

> **"Trimmed" means trimmed to the window we submitted — not dead time removed.**
> This doc previously claimed the opposite, and the assumption survived until someone
> watched the file. `job-request.ts` sends `StartTime`/`EndTime`; the vendor returns
> exactly that span, re-encoded. Measured on job `2a11168d` (2026-08-14):
> window 15.136 → 5196.343 = **5181.207s**, returned video **5181.268s**, a 0.06s
> match. No annotations, no rally detection, no cuts.
>
> Two consequences. A player who selects their whole video gets their whole video
> back, so deleting our 1.54 GB source in favour of a 1.33 GB / 2.2 Mbps re-encode of
> the same footage was a **downgrade** — which is why that policy is now retired (note
> above). And the offset between their timeline and ours is not unknown: it is
> `start_time_seconds` on the job row (see §3.6 of the integration spec). For a cut
> upload that is 0.

Results JSON was originally specced for R2. It moved: at ~1 MB, egress cost is worth
pennies, nobody external reads it, and the derivation engine that will consume it runs
in Supabase. **Put the data next to whatever computes on it.** The video sits in Azure
because that is the only place the _vendor_ can read it from.

The blob name is unchanged from the R2 key: `videos/{userId}/{matchId}/original.{ext}`,
still produced by `videoObjectKey()` in `object-keys.ts`. Keeping it matters — the
orphan sweeper identifies a stray by the match id in the **third path segment**, so a
tidier flat layout would have broken it silently.

> **The coupling that used to bite is gone.** `R2_BUCKET_VIDEOS` and `bucket_name` in
> the retired Worker's `wrangler.toml` had to be the same string — the write side and
> the read side of the same object, in two systems, with nothing but a human enforcing
> it. That drifted once and produced a perfect silent failure: uploads succeeded,
> `video_object_key` was recorded, and the vendor 404'd on every fetch with nothing
> looking wrong at either end. With one store there is one name, in one variable.

---

## 3. Why Azure, and what it cost us

Not a preference. The vendor's API docs constrain `VideoUrl` to
`https://<account>.blob.core.windows.net/<container>/<blob>`, "normally with a SAS
token", and state that other hosts are not supported. Asked directly whether that was
advisory, they said it was not: _"It needs to be an azure blob, unfortunately."_

Everything before that answer served the video from our own infrastructure — R2 behind
a Cloudflare Worker at `/v/{token}`. It worked, it was cheaper, and the vendor could
not read it, which is the whole reason it is gone.

### What the Worker was for, and what replaced each part

R2 had no consumer other than the vendor — in-app playback uses a local object URL, not
the stored file — so when the vendor could no longer fetch from our host, the store lost
its reason to exist. Two of the three things that justified it were genuinely lost, and
that is the cost of the move:

| Driver            | Under the Worker                                                                                                                                     | Now                                                                                                                                                                                                 |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Cost**          | zero R2 egress on 1–16 GB pulls                                                                                                                      | ~$0.09/match. Real, and irrelevant at pilot volume                                                                                                                                                  |
| **Observability** | `vendor_first_downloaded_at`, written by `resolve_video_access_token()` on every fetch — the "processing started" signal the vendor declined to send | **lost.** The replacement is their own `GET {BASE_URL}/jobs/{job_id}`, which is a better signal anyway — their actual queue state instead of our inference from a download log. Not wired yet (§10) |
| **Revocability**  | kill one job's URL on demand                                                                                                                         | **lost.** See below                                                                                                                                                                                 |

### Revocation, honestly

A SAS signed with the storage account key **cannot be withdrawn**. The signature is
verified arithmetically, so the only kill switches are rotating the account key (kills
every URL at once) or deleting the blob. Container stored-access-policies would give
per-policy revocation, but Azure allows five per container — they cannot be per-job.

`markUrlRetired()` still writes `video_token_revoked_at`, but it is **bookkeeping
only** — and it is not called `revoke()` precisely because it revokes nothing. Its one caller is the submit-failure path, where the POST never
reached the vendor and nobody outside this system has seen the URL, so the recorded
intent and the real exposure agree. If that stops being true, delete the blob.

Two things bound the exposure instead, and neither is as good as a kill switch:

1. `VENDOR_URL_TTL_SECONDS`, cut from 30 days to **14**. It was 30 when the number cost
   nothing; now the TTL _is_ the exposure rather than a ceiling above it.
2. ~~**Deleting the source blob once results are stored**~~. Retired in September 2026:
   the source is now the video we keep and play (§2). The 14-day TTL is the whole bound,
   which the product owner accepted — the SAS grants read access only to footage the
   vendor is already processing. If a tighter bound is ever needed, give the vendor a
   server-side copy under a staging key and delete that instead.

Note the earlier version of this section argued a presigned URL was unusable because
SigV4 caps expiry at 7 days. Azure SAS has no equivalent ceiling, so that constraint no
longer applies to anything here.

---

## 4. The upload path

Two Supabase edge functions became one Next.js route. `upload-video-r2` and
`delete-video-r2` existed because the Next runtime held no storage credentials — under
Azure it must, since the same account key signs the vendor's read SAS. Keeping them
would have meant the same secret in two places.

**`POST /api/splitstep/upload-url`** — auth via the normal `createClient()` session,
ownership checked with the admin client, returns a `cw` SAS for one blob name.

- `cw` — create and write, the minimum Put Block and Put Block List need. No read, no
  delete, no list. Whoever holds the URL can put bytes at exactly one name.
- **Twelve hours**, not the one hour the R2 presign used (six until the cap went to
  16 GB on 2026-12-05). A just-under-16 GB file takes ~3.6 hours at 10 Mbps and ~7.1 at
  5 Mbps, and a window that expires mid-upload fails with nothing but a 403 on a block
  PUT to explain it. Twelve hours covers a full-size file down to ~3 Mbps.
- The blob name comes from `videoObjectKey()`, which **throws** on a container outside
  `.mp4`/`.mov`. The old edge function's regex silently defaulted an unrecognised name
  to `.mp4`, producing a blob whose extension disagreed with its bytes.

**`src/lib/services/upload/azure-block-upload.ts`** — the browser side. Deliberately no
SDK: `@azure/storage-blob` exists to build credentials, and this code is handed one, so
including it would put a few hundred KB in the client bundle to gain nothing.
`next.config.ts` lists it under `serverExternalPackages` to keep that true.

```
PUT {sas}&comp=block&blockid={id}    once per 8 MiB chunk
PUT {sas}&comp=blocklist             once, naming the ids in order
```

Three things worth knowing:

- **A single PUT could never have worked.** Azure's Put Blob caps below the ~14.9 GiB the
  validator accepts. So did R2's 5 GiB single-PUT ceiling — the old path had the same
  defect and nobody had hit it yet.
- **Nothing is visible at the blob name until the block list commits.** An abandoned
  upload leaves uncommitted blocks that Azure garbage-collects after a week, rather than
  a corrupt half-video that looks complete.
- **Block ids must be equal-length base64** or the commit is rejected. They are the
  index zero-padded to six digits — enough for 20× the 50,000-block ceiling, so the
  width never changes with file size.

Each block retries up to three times on a dropped connection or a 5xx, and never on a
403 — that is an expired SAS, and retrying just spends three attempts reaching the same
answer.

> **CORS is the failure you will hit first.** The upload goes straight from the browser
> to Azure, so the storage account needs a CORS rule on the **blob service** before any
> of this works. Without it the browser reports an indistinguishable network error with
> no CORS wording anywhere. Allowed methods `PUT, GET, HEAD, OPTIONS`; allowed headers
> `x-ms-blob-type, x-ms-blob-content-type, x-ms-version, content-type`. The error
> message in `azure-block-upload.ts` names CORS explicitly for this reason.

---

## 5. The webhook

`POST /api/webhooks/splitstep` — `src/app/api/webhooks/splitstep/route.ts`.

Deliberately thin. The original spec had it running the derivation engine and
`calculate_match_stats` inline; that is wrong twice over. Webhook senders retry on
timeout, so slow inline work produces duplicate deliveries against partial state — and
this app runs on Vercel where the function ceiling is 60s. Derivation moves to a
Supabase Edge Function later, mirroring the SwingVision `process-match` pattern.

What it does, in order:

1. **Read the raw body first**, before any parsing can throw. If the payload differs
   from the docs at all, that log is the only thing that will tell you.
2. **Verify the HMAC.** `base64(HMAC-SHA256(SPLITSTEP_WEBHOOK_SECRET, raw_body))`,
   compared with a constant-time digest compare. This is the vendor's documented
   scheme — "encryption" in their email was loose phrasing for it.
3. **Record durably** via `record_splitstep_webhook()` before attempting anything else.
   That is what makes the envelope, and the urls inside it, recoverable by hand.
4. **Return 200.**
5. **On `job_completed`, in `after()`**: fetch `strokes_url`, write the JSON verbatim to
   `match-results`, then `finalize_splitstep_results()`; grade and derive. Beside that,
   started first: the trimmed video's Azure server-side copy (`trimmed_object_key`)
   and the players file (gzipped, `players_object_key`); the trajectories file lands
   before derivation, which reads it. Anything that misses is retried by the daily
   `/api/cron/archive-vendor-files` while its url lives.

### Authentication, in detail

The signature arrives in **`X-HMAC-Signature`** — confirmed by the vendor by email and
since added to their published docs. It leads `SIGNATURE_HEADERS`.

The rest of that list (`x-splitstep-signature`, `x-webhook-signature`, `x-signature`,
`x-signature-256`, `x-hub-signature-256`, `signature`, `x-webhook-secret`, `x-api-key`,
`authorization`) stays, for two reasons. It was a cheap hedge until real deliveries confirmed the
documented name (they have, since 2026-08-09). And the same array is the **redaction set**
for `safeHeaders()` — dropping `authorization` or `x-api-key` from it would start
writing credential values into `splitstep_webhook_deliveries`, which is worse than
carrying a few dead candidates.

Three outcomes, and the asymmetry is deliberate:

| Situation                                                             | Result                                     | Why                                                      |
| --------------------------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------- |
| A candidate header matches the HMAC                                   | accept, `signature_verified = true`        |                                                          |
| A candidate header carries the **raw secret** rather than a signature | accept, `signature_verified = false`, warn | proves they hold the secret; says nothing about the body |
| A candidate header is present and **wrong**                           | **401**                                    | a real failure, not an unknown-header problem            |
| **No** candidate header found                                         | **401**, log every header name received    | see below                                                |

A missing signature is refused once `SPLITSTEP_WEBHOOK_SECRET` is set. It used to be
accepted: the vendor has **no retry policy and a 30s connection timeout**, so a delivery
we refuse is gone permanently, and while the header name was unconfirmed, fail-closed
risked discarding valid results because we looked in the wrong place. That reason is
spent — every live delivery since 2026-08-09 has verified through `X-HMAC-Signature` —
so the default flipped to fail-closed (the check lives in
`src/lib/services/splitstep/webhook-auth.ts`). The refusal still logs the full set of
header names received, which is what identifies the right one if the vendor ever moves
it.

> **Pilot-only escape hatch.** `SPLITSTEP_WEBHOOK_ALLOW_UNSIGNED=true` accepts a delivery
> with no signature header (`signature_verified = false`, warned). Never leave it on in
> production. `SPLITSTEP_WEBHOOK_REQUIRE_SIGNATURE` is no longer read — fail-closed is
> the default, not an opt-in.
>
> Do **not** collapse `SIGNATURE_HEADERS` to one entry — it doubles as the redaction
> set, as above.

If `SPLITSTEP_WEBHOOK_SECRET` is unset entirely, the route runs unsigned and accepts
anything, logging a warning on every delivery.

### Why the download moved after the 200

It used to fetch the results JSON inline and only then respond. With a 30s vendor
timeout and no retries, a slow vendor host could hold our response past their deadline
and the delivery would be lost — carrying the `strokes_url` with it. Now the 200 goes out as
soon as the envelope is durable and the fetch runs in `after()` from `next/server`,
still inside the same invocation's `maxDuration`.

The old code also returned **500 on a failed download "to invite a retry"**. That was
wrong twice: no retry policy exists, so the 500 bought nothing, and it risked the
timeout. Recovery is now by hand from the stored url on `processing_jobs.sas_url` (valid ~7 days), or via
`GET {BASE_URL}/jobs/{job_id}`.

### Why the database functions

Recording a delivery is one atomic statement, not a read-modify-write. Two identical
deliveries arriving together would otherwise both miss the duplicate check.

- `record_splitstep_webhook()` — dedupes on a SHA-256 fingerprint of the raw body,
  matches the job by `external_job_id`, returns `already_stored` so retries are cheap
- `splitstep_status_rank()` — stops a retried or out-of-order delivery dragging a job
  backwards. `deriving` (7) and `derivation_failed` (8) rank above anything a webhook
  can carry (6), so the vendor cannot move a job once our engine has it
- `finalize_splitstep_results()` — records the stored key, or the failure reason

> Anything added to `processing_jobs_status_check` **must** also be added to
> `splitstep_status_rank()`. They are two halves of one state machine and nothing
> enforces that they agree. This already caused a bug: `deriving` was added to the
> constraint but not the rank function, fell to the `else -1` branch, and a late
> `queued` retry dragged a mid-derivation job backwards.

### Unmatched deliveries

A delivery whose `job_id` matches no row is answered **200, not 404** — there is no row
to attach it to and there never will be, so a retry replays the same dead end. The full
payload is logged and stored in `splitstep_webhook_deliveries` regardless, so nothing
is lost.

---

## 6. Deleting a match — where the bytes go

Deleting a match used to remove the row and leave everything else behind. A multi-GB
video stranded with nothing left that could even name it: the object key lives on
`processing_jobs`, which cascades away with the match.

`DELETE /api/matches/[matchId]` now runs three cleanups **before** the row delete, and
that ordering is load-bearing for exactly that reason. They run concurrently under
`Promise.all` — none reads another's output — each with its own `try`/`catch`:

1. **Video blobs**, deleted inline — **both** `video_object_key` and
   `trimmed_object_key`. This runtime already holds the storage account key because the
   same key signs the vendor's read SAS; under R2 it did not, which is the only reason
   this was ever a separate edge function. Blob names are deduped across every job for
   the match, since a re-submitted match points several jobs at one source blob; trimmed
   keys are per-job and naturally distinct.

   > Reading only the source key was a live bug for one commit. On older matches whose
   > source was removed by the since-retired reclaim, the trimmed copy is the **only**
   > video for that match, so deleting the match stranded several GB with nothing able to
   > name it — precisely the leak this whole section exists to prevent.

2. **Raw results JSON** in `match-results`, keyed off `processing_jobs.results_object_key`.
3. **Uploaded provider files** (SwingVision `.xlsx` and friends) in `match-data`.

Every step is **best-effort**. A stranded file is recoverable; a match the user cannot
delete is not. Storage failures log and the row delete proceeds regardless.

### The source video is no longer deleted when a job completes

Until September 2026 the webhook (and a daily `/api/cron/reclaim-videos` pass — route deleted) deleted the
source blob once the results JSON was stored and the vendor's trimmed re-encode had been
copied in. Both are gone, along with `reclaim-videos.ts`, `startTrimmedVideoCopy()` and
`trimmedCopyStatus()`:

- the vendor's copy turned out to be a lower-bitrate re-encode with no audio track, so
  swapping our file for it was a downgrade;
- the source is now cut to the selected window before upload, so keeping it costs no more
  than the vendor's copy did;
- it is also the only way to re-run a job, which `resubmit-job.ts` already relied on.

The only thing that removes a video now is deleting its match (above) or the orphan
sweeper (below).

### Webhook deliveries cascade too

`splitstep_webhook_deliveries.job_id` was `ON DELETE SET NULL`, which left the envelope
behind with no owner. `raw_body` is the vendor's full payload, and on a completion it
contains `strokes_url` — **a working credential to the results for about a week**. Retaining
that after a user deletes the match was a retention decision nobody made. It is now
`ON DELETE CASCADE`.

Unmatched deliveries — ones whose `external_job_id` matched no job — already have
`job_id = NULL` and no parent to cascade from, so they survive. Those are exactly the
"something is wrong" rows worth keeping.

### The sweeper

```bash
npx tsx scripts/cleanup-orphan-storage.ts            # dry run
npx tsx scripts/cleanup-orphan-storage.ts --apply    # delete
```

Sweeps all three stores for objects whose match no longer exists. The match id is the
third path segment in every layout we write, which is what identifies an orphan. It
**refuses to run if the match table comes back empty** — far more likely a failed query
or the wrong project than a genuinely empty database, and without that guard it would
wipe everything.

The video container is skipped unless `AZURE_STORAGE_ACCOUNT` and `AZURE_STORAGE_KEY`
are in `.env.local` — copy them from Vercel when you want to sweep, because that is
where an orphan costs money.

One Azure-specific wrinkle in `removeBatch`: `sweep()` breaks out of its delete loop on
the first throw, on the reasoning that a throwing batch means a transport or credential
failure and the rest would fail identically. Azure's `deleteBlob` throws on a 404, so
the store uses `deleteIfExists` **and** its own per-key `try`/`catch` — otherwise one
already-deleted blob would abort the entire sweep. The R2 entry got this for free
because S3 returns per-key failures in the response body instead of throwing.

Its first real run freed ~360 MB of pre-existing strays. Both live videos were verified
intact afterwards.

---

## 7. Upload progress, and jobs that stop moving

Two related fixes, because the matches list was showing fiction.

**The status was a fixture.** `getMatchAnalysis()` hash-cycled a hardcoded array and
never touched the database — every status word and percentage on screen was invented.
It is gone. `src/lib/data/match-analysis-server.ts` reads real `processing_jobs` rows,
one query for a whole page rather than one per row.

**Progress is stored, not just displayed.** The browser uploads straight to Azure and is
the only party that knows how it is going. `processing_jobs.upload_progress_percent`
(nullable `smallint`, 0–100) is written coarsely — **on a 2-point move or every 60
seconds, whichever comes first**.

That rule replaced `pct % 10 === 0`, which had a real bug: a chunk boundary that stepped
over a multiple of ten skipped the write entirely. On a slow upload enough skips in a
row is long enough for the job to read as paused — and, once, for the reaper to mark it
failed — underneath an upload that is still running. The 60-second floor is what makes that impossible regardless of
chunk size.

**A percentage is shown only while uploading.** The vendor sends queue and analysis
transitions with no percentage attached, so a bar for those stages would be invented
all over again. Those render a bare status word.

**Stalled uploads are reaped.** Close the tab mid-upload and the XHR dies with the page
— no catch block ever runs, and the row sits at `uploading` forever, indistinguishable
from an upload still in flight. Observed exactly that: a job wrote 0% and was never
touched again, showing "Uploading 0%" indefinitely.

**Quiet is two thresholds, not one.** Twenty minutes without a progress write and the
job reads **"Upload paused"** on the Matches row, the activity tray and the match page
(`isUploadPaused()`), and its uploader is emailed once. Nothing is failed: the job stays
`uploading`, because a tab whose computer wakes up carries the transfer on — one real
upload finished that way after four hours asleep. The match page offers the uploader
"Upload the video again", which ends the paused job first.

`reap_stalled_uploads()` then fails `pending`/`uploading` jobs whose `updated_at` has
been silent for **six hours** (`UPLOAD_ABANDONED_AFTER`, passed as `p_stale_after` by
every caller; the function's own fifteen-minute default is no longer used). Six hours is
the life of the upload credential, so nothing can finish past it. Keyed on **staleness,
not age** — a live upload keeps touching `updated_at` no matter how large the file. It
runs on the read path in `loadMatchAnalysis()` and, once the
`schedule_stalled_upload_sweep` migration is applied, every five minutes from `pg_cron`
(with `/api/cron/reap-stalled-uploads` sending the paused email). It is **not**
`SECURITY DEFINER`: RLS applies, so a signed-in caller only ever reaps their own.

**A failed job stops its tab.** Blobs are named per match, so two uploads of one match
share a staging area, and a tab that resumed after its job was failed could publish over
the newer upload. `splitstep/job-liveness.ts` is asked before the upload URL, before a
block after any pause, and before the commit; a failed (or deleted) job ends the upload
there. That is why the reaper threshold had to move with it: at fifteen minutes it would
end every upload whose laptop lid was closed over lunch.

---

## 8. Quota

The pilot allows 75 processing-hours/month per collegiate program and 2 per individual.
The `processing_usage` ledger existed from the first migration and nothing wrote to it.

`reserve_processing_quota()` now reserves the trimmed length **before** the vendor is
called — an allowance only checked afterwards cannot refuse anything. An advisory lock
per account+month makes the check and the insert atomic. Failures release; completion
reconciles the estimate against actual billed seconds. `reserveQuota()` at
`/api/splitstep/jobs` remains the sole authority — everything below only reads or
predicts what it will do.

Two things read the ledger without reserving anything, and both fail open rather than
block an upload on a bad read:

- **`peekQuota()`** (`src/lib/services/splitstep/quota.ts`) is a plain read of
  `processing_usage` — no insert, no advisory lock — summed the same way
  `reserve_processing_quota` sums (actual seconds where a job finished, the
  reservation otherwise, released rows excluded). `/api/splitstep/upload-url`'s
  handler calls it after `explainVideoRefusal` and before minting the SAS, and
  refuses with 429 when the match's `billable_seconds` will not fit; a failed or
  unreadable peek is logged and the upload proceeds, because `reserveQuota()` still
  guards the actual spend at submit.
- **The wizard's `quotaRefusal()` gate** (`new-match-wizard/validation.ts`) is the
  client-side mirror of the same question: `providerQuotaRefusal` refuses Advantage
  Intelligence at step 1 when the month's allowance is entirely spent, and
  `handleTrimContinue`/`handleCreateMatch` re-ask it for the trimmed window's real
  cost (`processingStrategy.billableSeconds()`) on Continue and again before
  `createProcessingJob`. Advisory only, and the trim-step Continue is never
  disabled — the refusal is raised on click and cleared the moment the window
  moves. For a **team** workspace the wizard's remaining-hours read goes through
  the `program_usage_total` RPC rather than a direct `processing_usage` select,
  because that table's RLS scopes rows to `created_by = auth.uid()` and a direct
  read would show one member's usage against the whole team's cap.

Only the `individual` tier is reachable: `public.users` has `plan` and `role` but
nothing tying a user to a program, so there is no membership to read. Inventing one
would hand every user a 75-hour allowance. `accountTypeFor()` in
`src/lib/services/splitstep/quota.ts` is the single place that changes when a program
model exists.

---

## 9. What is safe to change while redesigning the UI

Short answer: **all of it, except one file.**

The pipeline is server-side and database-backed. Nothing about storage, the webhook,
quota or job state depends on how a component looks, what it is called, or where it
renders. Restyling, re-laying-out, splitting or renaming presentational components
cannot break the integration.

| Layer                  | Files                                                                                                                                      | Safe to redesign?       |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| Wizard presentation    | `new-match-wizard/{DetailsStepContent,FileStepContent,PinnedLineBar,SourceStepContent,ScoreCell,StepIndicator,TrimStepContent,styles}.tsx` | **Yes, freely**         |
| Matches list & detail  | everything under `components/dashboard/matches/` except the wizard hook                                                                    | **Yes, freely**         |
| Wizard orchestration   | `new-match-wizard/useUploadMatchWizard.ts`                                                                                                 | **Careful — see below** |
| Everything server-side | `api/splitstep/`, `api/webhooks/splitstep/`, `lib/services/splitstep/`, `lib/services/upload/`, `supabase/functions/`                      | Untouched by UI work    |

### The one file to be careful with

`useUploadMatchWizard.ts`, roughly **lines 780–930**. That block is the entire
browser-side upload contract, and it is four things in sequence:

1. `POST /api/splitstep/upload-url` → write SAS + blob name
2. `uploadFileInBlocks()` from `lib/services/upload/azure-block-upload.ts` — the chunked
   transfer. **XHR, not `fetch`, deliberately**: `fetch` still has no upload-progress
   event, and progress is the whole point
3. its `onProgress` callback → writes `upload_progress_percent`
4. `video_object_key` written to the job row, `status: 'uploaded'`

Four rules keep it working no matter what the UI looks like:

- **Never log the SAS URL.** It is a six-hour write credential, and the browser console
  outlives the upload — it survives screen shares, extensions, and anyone opening
  devtools. Log the blob name, which is what you want when debugging anyway.
- **Keep writing `upload_progress_percent`.** Stop and the job reads as paused after 20
  minutes of silence, and the reaper (§7) fails it after six hours — the progress write
  _is_ the heartbeat.
- **Keep the `beforeunload` guard around the whole transfer.** The wizard has already
  closed by then, so it is the only thing telling the user the work is not finished.
- **The upload outlives the wizard.** It continues in the background after the user
  navigates away. If you change navigation or unmount behaviour, verify a large upload
  still completes.

Everything else in that file — step order, copy, validation messages, which fields
appear on which step — is presentation and can move freely.

### Two UI gaps worth fixing during the redesign

- ~~**There is no toast or banner system.**~~ **Closed** on
  `claude/pilot-program-roadmap-724bdb`. `ToastProvider` wraps the dashboard shell and
  `UploadFailureListener` subscribes to `match-upload-failed`, which had been dispatched
  from three places to nobody. Errors do not auto-dismiss; success and info do.
- ~~**The matches list does not live-update.**~~ **Already false when this was
  written.** `useLiveMatchAnalysis` drives the matches list, the activity tray and the
  match page's progress panel. A job moving `queued → processing → completed` updates in
  place.

---

## 10. Known gaps

Three gaps in the earlier version of this doc are now closed — HMAC auth, the download
ordering, and match-deletion cleanup. What remains is almost entirely vendor-side.

**Blocking, on the vendor:**

- ~~**`SPLITSTEP_API_URL` and `SPLITSTEP_API_KEY` are not yet in hand.**~~ In hand, and
  set on Vercel for **Preview only** — Production submissions 503. A real 86-minute match
  has since gone end-to-end
  (browser → Azure → vendor → signed webhook → results + trimmed video).
- ~~**The 8,000,000,000-byte size limit is unconfirmed for our account.**~~ Settled
  2026-12-05: SplitStep raised our limit to 16 GB, and `MAX_VIDEO_SIZE_BYTES` is now
  16e9 − 1. Rejecting at the file picker is recoverable and having the vendor refuse an
  uploaded file is not, so confirm with the vendor before raising it again.
- **Phase 2 (derivation) is gated on three answers** — see §11.

**Ours, not blocking:**

- **~~Nothing calls `POST /api/splitstep/jobs`.~~** Closed. The wizard submits automatically
  once the upload finishes, and a submit failure leaves the job at `status: 'uploaded'`
  rather than marking it failed, so a retry needs nothing re-uploaded.
- ~~**Playback is not wired.**~~ Closed on the pilot branch (merged in PR #131):
  `mintPlaybackSas()` (read-only, 30 minutes) plus `MatchVideoCard` on the match page
  stream the trimmed video direct from Azure — proxying breaks range requests. The
  orphaned `match-video-panel.tsx` was deleted with it. This is what makes the
  egress-cost bullet below live rather than hypothetical.
- **Retry after a vendor `job_failed` is a budget decision, not code.** The submit
  route handles the cheap case — a job stuck at `uploaded`, no vendor job, bytes
  already in Azure — and refuses when `external_job_id` is set, because retrying a
  vendor-failed job means re-reserving quota and paying for a second vendor job on one
  match. Whether a re-run may cost a program's 75 hours twice should be answered
  before it is coded. A genuinely stalled job
  (`85518306-2baf-427e-ad6c-79555041a523`) is waiting to be the retry path's first
  real test on a Preview deploy.
- **Played videos are in Azure, and object storage with free egress would be cheaper.**
  Egress is the whole argument: ~$0.087/GB against $0 on R2 or a similar store, with
  storage a wash. Azure won on the deadline, not on merit — a SAS expires and
  Azure→Azure copy is one server-side call, while copying out means streaming gigabytes
  through a proxy. The R2 code is deleted, so acting on this is now a build, not a
  revival; at pilot volume the bill does not justify one. Revisit if playback traffic
  grows.
- ~~**The job status endpoint is unused, and now matters more.**~~ **Wired,
  2026-09-28** (`claude/video-retry-failure-surfacing-055fd8`): `reconcile.ts`
  polls `GET {BASE_URL}/jobs/{job_id}` for jobs still `submitting`/`queued`/
  `processing` with a vendor id whose `updated_at` is more than 30 minutes old
  (capped, rate-limited to once per 10 minutes per job), and its results sweep
  (`recoverUndeliveredResults`) re-runs the webhook's own `secureResults` →
  `gradeResults` → `deriveAndPublish` sequence for a `completed` job whose
  delivery never landed. `vendor_first_downloaded_at` still is not the signal
  this replaces it with — see below. Both sweeps ran only on a page read
  until 2026-10-25; they now also run unscoped every ten minutes from
  `pg_cron` (`/api/cron/reconcile-vendor-jobs`), so a lost delivery's
  ready/failed email no longer waits for the uploader's next visit.
- **`vendor_first_downloaded_at`, `vendor_last_downloaded_at` and `vendor_request_count`
  are permanently null.** Only the retired Worker wrote them. Nothing in `src/` reads them,
  but `docs/ux-overhaul-brief.md` plans a "Processing" status on the first — that plan
  needs the job-status endpoint instead. The columns are left in place rather than
  dropped; decide once the replacement is wired.
- ~~**`video_id` and the structured `error` object are not promoted to columns.**~~
  **`error.code` / `category` / `step` are promoted and used, 2026-09-28.** The
  webhook writes them via `record_splitstep_webhook` (`error_code`,
  `error_category`, `error_step` on `processing_jobs`); `reconcile.ts` writes
  the same three columns too — `JOB_STALE` or a vendor failure code from its
  poll, `RESULTS_DELIVERY_LOST` from either the poll (a completed job whose
  delivery never arrived) or the results sweep (a delivery whose download
  failed); and `submit-match-video.ts` writes a stalled-submit code
  (`QUOTA_EXCEEDED`, `NOT_ELIGIBLE`, `INVALID_METADATA`, `NOT_CONFIGURED`) from
  the browser when `/api/splitstep/jobs` refuses a submission. `derive-and-
publish.ts` writes `DERIVATION_REFUSED` / `DERIVATION_ERROR` on the
  derivation side, and `CAMERA_ANGLE` (as `failed` / `invalid_input`, allowance
  released, nothing published) when the vendor's `player_detection_score` is
  under 0.2: see `camera-check.ts`. `classifyFailure()` (`src/lib/data/match-analysis.ts`) only
  reads all of these — it writes none of them — to decide what a failed job's
  recovery card offers. `video_id` alone is still not promoted; the full error
  object is retained in `raw_body` regardless.
- **Only the `individual` quota tier is reachable** (§8).
- **Ten older migration files carry no applied version stamp.** Pre-existing drift, not
  from this work; each needs verifying against the live DB before `supabase db push` is
  trusted.

---

## 11. Phase 2 — where the derivation engine actually stands

This changed materially since the first version of this doc and is the most important
thing to know if you are picking the project up.

**The gate is no longer a missing fixture.** Two real full-match payloads are committed
on the `splitstep-derivation` branch (1,076 and 1,130 strokes; 156 and 168 rallies).
`src/lib/services/splitstep/derivation/` parses, groups, brackets and grades them, with
a Playwright suite over both.

**It writes nothing to the database, on purpose.** `points.won_by_player1` is `NOT NULL`
and `shots.point_id` is `NOT NULL`, so there is no schema-legal way to persist one
derived shot without first committing to a winner for _every_ point in the match. The
payload has no point-winner field, and the two signals we can derive one from agree
**88% on the clean fixture and 43% on the degraded one** — worse than chance, with no
third signal to arbitrate.

So a completed job correctly rests at "processed, analysis pending" with a quality
report attached.

Full analysis, including everything the fixtures answered and the six new questions they
raised, is in **`docs/splitstep-vendor-questions.md`** on the `splitstep-derivation`
branch. The three that block Phase 2 are **Q8** (what `in` means on a serve), **Q9**
(where deuce/advantage points go), and **Q13** (is a point-winner field coming).

---

## 12. Environment

| Variable                                 | Where                          | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AZURE_STORAGE_ACCOUNT`                  | Vercel, **per environment**    | storage account name. `advantagedashboardca` (**Canada East**) since 2026-09-03: the vendor's GPU workers are local machines in Montreal and a West US 2 download of a 1 GB match timed out 19 minutes in (job 74cea58e); they will not add retries, so the bytes moved next to them instead. `advantagedashboard` (West US 2) is the retired predecessor — keep it until every job whose 14-day `VideoUrl` was signed against it has finished |
| `AZURE_STORAGE_KEY`                      | Vercel, **per environment**    | account key. Signs **both** the browser's write SAS and the vendor's read SAS                                                                                                                                                                                                                                                                                                                                                                  |
| `AZURE_STORAGE_CONTAINER`                | Vercel, **per environment**    | `advantage-videos`                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `NEXT_PUBLIC_SITE_URL`                   | Vercel, **per environment**    | builds the vendor's WebhookUrl. One value shared across Production and Preview means a preview hands them the production origin, where the route does not exist                                                                                                                                                                                                                                                                                |
| `SPLITSTEP_WEBHOOK_SECRET`               | Vercel                         | HMAC key, **issued by the vendor**. Unset = unsigned mode, which accepts anything                                                                                                                                                                                                                                                                                                                                                              |
| `SPLITSTEP_WEBHOOK_ALLOW_UNSIGNED`       | Vercel                         | `true` = accept a delivery with no signature header while the secret is set. **Pilot-only; never in production.** Unset = fail-closed, the default. (Replaces `SPLITSTEP_WEBHOOK_REQUIRE_SIGNATURE`, which is no longer read — a leftover value is harmless)                                                                                                                                                                                   |
| `SPLITSTEP_API_URL`, `SPLITSTEP_API_KEY` | Vercel, **Preview only today** | key issued by the vendor. Production submissions 503 until set there                                                                                                                                                                                                                                                                                                                                                                           |
| `CRON_SECRET`                            | Vercel                         | any long random string, checked as `Authorization: Bearer <secret>`, fail closed. Protects every `/api/cron/*` route (`src/lib/services/cron-auth.ts`). Not yet set in Vercel                                                                                                                                                                                                                                                                  |

Note that the account key is the only credential and it does everything, which is why
the write SAS is scoped to `cw` on one blob name — that scope is the containment, not
the key.

Per-environment matters as much here as it does for `NEXT_PUBLIC_SITE_URL`. A Preview
deployment sharing Production's storage account is not a smaller problem than sharing an
origin: it is test uploads landing in the container real athlete video lives in.

`.env.example` carries names only, never values. Both vendor secrets arrive over a
single-use link — put them straight into Vercel, and never paste one into a terminal
where it lands in shell history.

---

## 13. Testing without the vendor

```bash
npx tsx scripts/splitstep-webhook-test.ts --url https://www.advantage-analytics.dev
```

Nine scenarios: queued → completed → duplicate → out-of-order → failed → unmatched →
malformed → wrong-secret → **valid signature over a tampered body**. It asserts what
actually landed in the database and the bucket, and it **signs payloads with a real
HMAC** rather than sending the raw secret, so it exercises the same path a vendor
delivery will.

No url on a completion is mocked: it uploads fixtures to `match-results` and signs them,
standing in for the results JSON, the players JSON and the trimmed video, so the downloads
run over real HTTP. Everything must be kept — the suite asserts the players file is
stored gzipped and inflates to the fixture, and that `trimmed_object_key` is set (the
copy started), and it deletes the copied blob on the way out. Because all of it happens in `after()`, the assertions poll rather than
checking immediately.

Everything it creates is removed on the way out.

> Two traps this suite fell into itself, both worth not repeating: the
> `results_object_key` assertion read once instead of polling (`status` flips
> synchronously inside the RPC, so the wait it relied on returns before the download
> starts), and the duplicate-delivery body was a hand-maintained second copy that
> stopped being byte-identical the moment a field was added to the first. It is one
> `completionBody` const now, because "identical body" is that test's entire premise.

Last run before the September 2026 change: all green, `signature_verified: true`, results
stored. Re-run it against a Preview deploy of the change to confirm no copy is started.

> If every delivery comes back `signature_verified: false`, the deployed build predates
> the secret being set. Redeploy — Vercel injects env vars at deploy time. This has
> already caused one false "the test is broken" diagnosis.

`scripts/splitstep-submit.ts` submits one job by hand. It defaults to a **dry run** that
prints the payload in plain English — read it before spending a job. The two fields most
likely to be wrong are invisible when wrong: `InitialTopPlayer` is camera-relative at the
first frame (not player1), and `SetGameScores` is ordered top-player-first. Get either
backwards and every statistic is attributed to the wrong player with nothing looking off
in the UI.

### Testing the storage path without the vendor

The SAS mint is verifiable on its own, and it is worth doing before spending a job —
what the vendor does with the URL is exactly what `curl` does:

```bash
curl -sI "<the VideoUrl the dry run printed>"
```

`200` with a `content-length` matching the file means the vendor can fetch it. `403`
with `AuthenticationFailed` means the SAS is wrong, expired, or not yet valid — the last
of which is why every SAS is backdated five minutes for clock skew.

For the upload path, **test with a file over 256 MB.** Anything smaller commits in a
single block and proves nothing about chunking, which is the part that is new.

---

## 14. Gotchas that will each cost you an hour

Every one of these has already cost someone one.

**Migrations applied through the Supabase MCP get stamped with the MCP's own version,
not your filename's.** Files named `20260802000000` went live as `20260802083544`.
`supabase db push` compares by version, so it will happily try to replay migrations the
database already has. After applying through the MCP, read the version back out of
`supabase_migrations.schema_migrations` and rename the file to match. Ten older files
still carry this drift.

**A missing Azure CORS rule looks exactly like a network outage.** The browser blocks
the cross-origin PUT and reports an indistinguishable error with no CORS wording, so the
job fails with a message that points nowhere near the cause. It is the first thing to
check on a new storage account. (§4 lists the rule.)

**Azure's `deleteBlob` throws on 404, unlike S3.** Anywhere a delete runs in a loop, use
`deleteIfExists` and catch per key — the orphan sweeper aborts its whole run on the
first throw, so one already-deleted blob would silently stop the sweep. (§6.)

**A SAS that is "not yet valid" returns the same 403 as an expired one.** If the server
clock runs fast, a freshly minted SAS is rejected with `AuthenticationFailed` and
nothing indicates the start time is the problem. Every SAS here is backdated five
minutes for that reason; do not remove it.

**Anything added to `processing_jobs_status_check` must also be added to
`splitstep_status_rank()`.** They are two halves of one state machine and nothing
enforces agreement. This already broke once: `deriving` was added to the constraint but
not the rank function, fell to the `else -1` branch, and a late `queued` retry dragged a
mid-derivation job backwards.

**No root `middleware.ts` exists**, so the webhook route is reachable today. If anyone
ever adds one, note that `publicPaths` in `src/lib/supabase/middleware.ts:43` does
**not** include `/api/webhooks` — an unauthenticated vendor POST would 307 to `/login`.
Their side sees a redirect; you see nothing.

**Don't route a test video through `src/lib/video/compress.ts`.** It transcodes to 720p
(`-vf scale=-2:720`), which is under the vendor's 1080p floor.

**The repo is public.** It was made public to enable Vercel git auto-deploy on Hobby.
Every commit is world-readable — secrets in env only, and never commit a test video or
its URL.

**Vercel injects env vars at deploy time**, and `NEXT_PUBLIC_*` values are inlined at
build. Changing one in the dashboard does nothing until you redeploy. A mismatched
`STRIPE_WEBHOOK_SECRET` once let payments succeed silently without upgrading the plan;
the same failure shape applies here.
