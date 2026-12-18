/**
 * Give existing match videos a list-row thumbnail
 * (`matches.video_thumbnail_key`, `thumbnails/{matchId}/{uuid}.jpg`).
 *
 * New uploads capture theirs in the browser; this is for the matches uploaded
 * before that, and for any upload whose browser could not read a frame.
 *
 *   npx tsx scripts/backfill-match-thumbnails.ts                  # dry run: which matches, from which copy
 *   npx tsx scripts/backfill-match-thumbnails.ts --apply          # the first 10
 *   npx tsx scripts/backfill-match-thumbnails.ts --apply --limit 25
 *   npx tsx scripts/backfill-match-thumbnails.ts --apply --match <match-id>
 *
 *   npx tsx scripts/backfill-match-thumbnails.ts --black          # dry run: which STORED thumbnails are black
 *   npx tsx scripts/backfill-match-thumbnails.ts --black --apply  # replace them
 *
 * `--black` is for images a browser stored before the capture refused blank
 * frames (Safari can report a frame it never painted). It reads every stored
 * thumbnail and touches only the black ones.
 *
 * Small batches on purpose: `--limit` defaults to 10 and matches are done one
 * at a time. Run it again for the next batch.
 *
 * Safe to re-run:
 * - The row is written only while it still holds the key this run read (NULL,
 *   or the black image's), so a thumbnail a browser stored meanwhile is never
 *   replaced. The image this run uploaded is then deleted again.
 * - A black frame is never stored, whichever mode read it.
 * - A match with no readable video is reported and skipped, every time.
 * - Nothing is ever deleted except this run's own unused image and, after its
 *   replacement is recorded, a black one.
 *
 * How a frame is read: ffmpeg seeks inside the video over HTTP (a short-lived
 * read URL, never printed), so only a few megabytes are fetched however large
 * the file is. The playback copy is preferred (R2: no egress); then our copy
 * of the vendor's re-encode; then the original upload.
 *
 * The frame is halfway between the first point (where the match has points)
 * and the end — the same rule as the browser capture (`thumbnailCaptureTime`).
 *
 * Needs `ffmpeg` and `ffprobe` on PATH.
 *
 * Env (the shell wins over the local env file): NEXT_PUBLIC_SUPABASE_URL,
 * SUPABASE_SERVICE_ROLE_KEY, AZURE_STORAGE_ACCOUNT, AZURE_STORAGE_KEY,
 * AZURE_STORAGE_CONTAINER, and for copies in R2 the read pair
 * R2_ACCOUNT_ID / R2_BUCKET_VIDEOS / R2_READ_ACCESS_KEY_ID /
 * R2_READ_SECRET_ACCESS_KEY. Prints no URL and no secret.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { createClient } from "@supabase/supabase-js";

import {
  isBlankFrame,
  isThumbnailKeyFor,
  looksLikeJpeg,
  THUMBNAIL_HEIGHT_PX,
  THUMBNAIL_MAX_BYTES,
  THUMBNAIL_WIDTH_PX,
  thumbnailCaptureTime,
  thumbnailObjectKey,
} from "../src/lib/match-thumbnail";
import { azureThumbnailStorage } from "../src/lib/services/match-thumbnail/storage";
import { mintPlaybackSas } from "../src/lib/services/splitstep/video-url/azure-sas";
import {
  mintR2Playback,
  resolveR2Config,
} from "../src/lib/services/video-storage/r2";
import { loadEnvLocal } from "./lib/env";

loadEnvLocal();

const run = promisify(execFile);

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const BLACK = args.includes("--black");
const limitArg = args.indexOf("--limit");
const LIMIT = limitArg >= 0 ? Number(args[limitArg + 1]) : 10;
if (!(LIMIT > 0)) throw new Error("--limit needs a positive number");
const matchArg = args.indexOf("--match");
const ONLY_MATCH = matchArg >= 0 ? args[matchArg + 1] : null;
if (matchArg >= 0 && !ONLY_MATCH) throw new Error("--match needs a match id");

/** A read URL good for one ffmpeg run. Server-side only; never logged. */
const SOURCE_URL_TTL_SECONDS = 15 * 60;
const FFMPEG_TIMEOUT_MS = 120_000;

function admin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed",
    );
  }
  return {
    db: createClient(url, key, { auth: { persistSession: false } }),
    url,
  };
}

type Db = ReturnType<typeof admin>["db"];

interface Source {
  matchId: string;
  /** For the report: which copy the frame comes from. */
  kind: "playback (R2)" | "playback" | "vendor copy" | "original";
  store: "r2" | "azure";
  key: string;
  /** The black image to replace; null for a match with no thumbnail. */
  oldKey: string | null;
}

interface JobRow {
  match_id: string;
  created_at: string;
  video_object_key: string | null;
  trimmed_object_key: string | null;
  playback_object_key: string | null;
  playback_status: string | null;
  playback_store: string | null;
}

function sourceOfJob(job: JobRow): Omit<Source, "matchId" | "oldKey"> | null {
  if (job.playback_object_key && job.playback_status === "ready") {
    return job.playback_store === "r2"
      ? { kind: "playback (R2)", store: "r2", key: job.playback_object_key }
      : { kind: "playback", store: "azure", key: job.playback_object_key };
  }
  if (job.trimmed_object_key) {
    return { kind: "vendor copy", store: "azure", key: job.trimmed_object_key };
  }
  if (job.video_object_key) {
    return { kind: "original", store: "azure", key: job.video_object_key };
  }
  return null;
}

/**
 * Matches with a video and no thumbnail (or, with `--black`, a black one), by
 * id so every run sees one order.
 */
async function pending(db: Db): Promise<Source[]> {
  const sources = new Map<string, Source>();

  // Paged: the API returns at most 1000 rows to one select, and a silent
  // cut-off here would report matches as done that were never read.
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const jobs = await db
      .from("processing_jobs")
      .select(
        "match_id, created_at, video_object_key, trimmed_object_key, playback_object_key, playback_status, playback_store",
      )
      .not("match_id", "is", null)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + PAGE - 1);
    if (jobs.error) {
      throw new Error(`Could not read jobs: ${jobs.error.message}`);
    }
    const rows = (jobs.data ?? []) as JobRow[];
    // Newest job first, so the first source seen for a match is its current one.
    for (const job of rows) {
      if (sources.has(job.match_id)) continue;
      const source = sourceOfJob(job);
      if (source) {
        sources.set(job.match_id, {
          matchId: job.match_id,
          oldKey: null,
          ...source,
        });
      }
    }
    if (rows.length < PAGE) break;
  }

  const ids = [...sources.keys()];
  const wanted = new Map<string, string | null>();
  for (let i = 0; i < ids.length; i += 200) {
    const rows = db
      .from("matches")
      .select("id, video_thumbnail_key")
      .in("id", ids.slice(i, i + 200));
    const { data, error } = await (BLACK
      ? rows.not("video_thumbnail_key", "is", null)
      : rows.is("video_thumbnail_key", null));
    if (error?.code === "42703") {
      throw new Error(
        "matches.video_thumbnail_key does not exist yet: apply " +
          "supabase/migrations/20261123160122_matches_video_thumbnail_key.sql first",
      );
    }
    if (error) throw new Error(`Could not read matches: ${error.message}`);
    for (const row of data ?? []) {
      wanted.set(row.id as string, row.video_thumbnail_key as string | null);
    }
  }

  const found = [...sources.values()]
    .filter((s) => wanted.has(s.matchId))
    .filter((s) => !ONLY_MATCH || s.matchId === ONLY_MATCH)
    .map((s) => ({ ...s, oldKey: wanted.get(s.matchId) ?? null }))
    .sort((a, b) => a.matchId.localeCompare(b.matchId));
  return BLACK ? onlyBlack(found) : found;
}

/** The sources whose stored thumbnail is black. */
async function onlyBlack(found: Source[]): Promise<Source[]> {
  // One download and one ffmpeg run per stored image, so say how far along
  // it is.
  console.log(`Checking ${found.length} stored thumbnail(s) for black…`);
  const black: Source[] = [];
  for (const [index, source] of found.entries()) {
    if (index > 0 && index % 25 === 0) {
      console.log(`  checked ${index} of ${found.length}`);
    }
    const { matchId, oldKey } = source;
    // The column is user-writable: only this match's own image is ever read.
    if (!oldKey || !isThumbnailKeyFor(matchId, oldKey)) continue;
    try {
      const url = readUrl({ store: "azure", key: oldKey });
      if (await isBlackImage(url)) black.push(source);
    } catch (error) {
      console.log(`  -- ${matchId}  unreadable image: ${safeMessage(error)}`);
    }
  }
  return black;
}

/** Whether a 320x180 thumbnail, by URL or path, is effectively all black. */
async function isBlackImage(image: string): Promise<boolean> {
  const { stdout } = await run(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-i",
      image,
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgba",
      "-",
    ],
    { timeout: FFMPEG_TIMEOUT_MS, encoding: "buffer" },
  );
  if (stdout.length === 0) throw new Error("ffmpeg decoded no pixels");
  return isBlankFrame(stdout);
}

function readUrl(source: Pick<Source, "store" | "key">): string {
  if (source.store === "r2") {
    if (!resolveR2Config("read").ok) {
      throw new Error("the copy is in R2 and R2's read pair is not set");
    }
    return mintR2Playback({
      key: source.key,
      ttlSeconds: SOURCE_URL_TTL_SECONDS,
    }).playbackUrl;
  }
  return mintPlaybackSas({
    blobName: source.key,
    ttlSeconds: SOURCE_URL_TTL_SECONDS,
    stable: false,
  }).playbackUrl;
}

async function durationOf(url: string): Promise<number> {
  const { stdout } = await run(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      url,
    ],
    { timeout: FFMPEG_TIMEOUT_MS },
  );
  const seconds = Number(stdout.trim());
  if (!(seconds > 0)) throw new Error("ffprobe reported no duration");
  return seconds;
}

async function firstPointSeconds(
  db: Db,
  source: Source,
): Promise<number | null> {
  const matchId = source.matchId;
  const { data } = await db
    .from("points")
    .select("video_time")
    .eq("match_id", matchId)
    .not("video_time", "is", null)
    .order("video_time", { ascending: true })
    .limit(1);
  const raw = data?.[0]?.video_time;
  const value = raw === null || raw === undefined ? NaN : Number(raw);
  if (!Number.isFinite(value)) return null;
  return Math.max(0, value);
}

async function grabFrame(url: string, atSeconds: number, out: string) {
  const box = `${THUMBNAIL_WIDTH_PX}:${THUMBNAIL_HEIGHT_PX}`;
  await run(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-y",
      // Before `-i`: an input seek, so ffmpeg range-requests near the frame
      // instead of reading the file up to it.
      "-ss",
      atSeconds.toFixed(2),
      "-i",
      url,
      "-frames:v",
      "1",
      "-vf",
      `scale=${box}:force_original_aspect_ratio=decrease,` +
        `pad=${box}:(ow-iw)/2:(oh-ih)/2:black`,
      "-q:v",
      "4",
      "-f",
      "image2",
      out,
    ],
    { timeout: FFMPEG_TIMEOUT_MS },
  );
}

/** ffmpeg's errors quote its arguments; the read URL must not reach a log. */
function safeMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text
    .replace(/https?:\/\/\S+/g, "<url>")
    .split("\n")[0]
    .slice(0, 200);
}

async function main() {
  const { db, url } = admin();
  const storage = azureThumbnailStorage();
  if (!storage.available()) {
    throw new Error("AZURE_STORAGE_ACCOUNT / _KEY / _CONTAINER are needed");
  }

  const all = await pending(db);
  const batch = all.slice(0, LIMIT);
  console.log(`Project: ${new URL(url).host}`);
  console.log(
    `${all.length} match(es) have a video and ` +
      `${BLACK ? "a black" : "no"} thumbnail; ` +
      `${APPLY ? "doing" : "would do"} ${batch.length} this run.`,
  );
  if (!APPLY) {
    for (const s of batch) console.log(`  ${s.matchId}  from ${s.kind}`);
    console.log("Dry run: nothing written. Pass --apply to run.");
    return;
  }

  const dir = mkdtempSync(join(tmpdir(), "match-thumbs-"));
  let stored = 0;
  let skipped = 0;
  try {
    for (const source of batch) {
      const out = join(dir, `${source.matchId}.jpg`);
      try {
        const sourceUrl = readUrl(source);
        const duration = await durationOf(sourceUrl);
        const at = thumbnailCaptureTime({
          durationSeconds: duration,
          startSeconds: await firstPointSeconds(db, source).catch(() => null),
        });
        await grabFrame(sourceUrl, at, out);

        const bytes = new Uint8Array(readFileSync(out));
        if (!looksLikeJpeg(bytes) || bytes.length > THUMBNAIL_MAX_BYTES) {
          throw new Error(
            `ffmpeg wrote ${bytes.length} bytes, not a thumbnail`,
          );
        }

        if (await isBlackImage(out)) throw new Error("that frame is black too");

        const key = thumbnailObjectKey(source.matchId, randomUUID());
        await storage.put(key, bytes);
        const write = db
          .from("matches")
          .update({ video_thumbnail_key: key })
          .eq("id", source.matchId);
        const { data, error } = await (
          source.oldKey
            ? write.eq("video_thumbnail_key", source.oldKey)
            : write.is("video_thumbnail_key", null)
        ).select("id");
        if (error || (data ?? []).length !== 1) {
          // Somebody stored one meanwhile, or the match is gone. Either way
          // this image is nobody's.
          await storage.delete(key).catch(() => undefined);
          throw new Error(
            error?.message ?? "the match's thumbnail changed meanwhile",
          );
        }
        if (source.oldKey) {
          await storage.delete(source.oldKey).catch(() => {
            console.log(`  -- ${source.matchId}  old black image left behind`);
          });
        }
        stored += 1;
        console.log(
          `  ok ${source.matchId}  ${source.kind}  @${Math.round(at)}s  ${bytes.length} B`,
        );
      } catch (error) {
        skipped += 1;
        console.log(`  -- ${source.matchId}  skipped: ${safeMessage(error)}`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(
    `Stored ${stored}, skipped ${skipped}. ` +
      `${Math.max(0, all.length - batch.length)} left for the next run.`,
  );
}

main().catch((error) => {
  console.error(safeMessage(error));
  process.exit(1);
});
