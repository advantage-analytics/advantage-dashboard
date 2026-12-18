"use client";

import { useState } from "react";

import { discardPreparedVideo, prepareVideoForUpload } from "@/lib/video/trim";

/** The window cut out of the picked file, in seconds. Any match clip has it. */
const CUT_START_SECONDS = 1;
const CUT_END_SECONDS = 6;

/**
 * Runs the two things the upload wizard does to a picked video before any
 * bytes move, with the wizard's own code, and prints each result. Both steps
 * end in a line that starts PASS or FAIL so a person or a script can read it.
 */
export function VideoCutCheck() {
  const [lines, setLines] = useState<string[]>([]);

  async function run(file: File) {
    const startedAt = performance.now();
    const elapsed = () =>
      `${((performance.now() - startedAt) / 1000).toFixed(1)}s`;
    const said: string[] = [];
    const say = (line: string) => {
      said.push(line);
      setLines([...said]);
    };
    // A library that fails as it loads on the page rejects where nothing is
    // waiting. The same failure inside the worker never reaches the page at
    // all: it shows below as a cut stopped while starting.
    const onRejection = (event: PromiseRejectionEvent) =>
      say(`FAIL unhandled: ${String(event.reason?.message ?? event.reason)}`);
    window.addEventListener("unhandledrejection", onRejection);

    try {
      // The same named dynamic import the wizard's probe makes.
      const { readContainerVideoFormat } =
        await import("@/lib/video/container-frame-rate");
      const format = await readContainerVideoFormat(file);
      say(
        format
          ? `PASS library on the page: codec ${format.videoCodec ?? "unnamed"} (${elapsed()})`
          : `FAIL library on the page: the container could not be read (${elapsed()})`,
      );
    } catch (error) {
      say(`FAIL library on the page: ${(error as Error).message}`);
    }

    try {
      let progressed = false;
      const prepared = await prepareVideoForUpload(file, {
        startSeconds: CUT_START_SECONDS,
        endSeconds: CUT_END_SECONDS,
        onProgress: () => {
          progressed = true;
        },
      });
      if (prepared.trimmed) {
        say(
          `PASS cut in the worker: ${prepared.mode}, ${prepared.durationSeconds.toFixed(1)} s, ${prepared.file.size} bytes, progress ${progressed ? "reported" : "not reported"} (${elapsed()})`,
        );
        await discardPreparedVideo(prepared.storageName);
      } else {
        say(
          `FAIL cut in the worker: ${prepared.reason}${prepared.cause ? `, ${prepared.cause}` : ""}${prepared.errorSignature ? `, ${prepared.errorSignature}` : ""} (${elapsed()})`,
        );
      }
    } catch (error) {
      say(`FAIL cut in the worker: ${(error as Error).message}`);
    } finally {
      window.removeEventListener("unhandledrejection", onRejection);
      say("DONE");
    }
  }

  return (
    <main className="mx-auto flex max-w-[640px] flex-col gap-4 p-10">
      <h1 className="text-[16px] font-medium text-[var(--ink-900)]">
        Video cut self-check
      </h1>
      <p className="text-[13px] text-[var(--ink-600)]">
        Pick any video of six seconds or more. Nothing is uploaded. A worker
        that never starts is stopped after 30 seconds, so a broken build still
        ends in a result.
      </p>
      <input
        type="file"
        accept="video/*,.mkv,.mov"
        aria-label="Video to check"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void run(file);
        }}
      />
      <pre
        data-testid="video-cut-result"
        className="text-[12px] whitespace-pre-wrap text-[var(--ink-900)]"
      >
        {lines.join("\n")}
      </pre>
    </main>
  );
}
