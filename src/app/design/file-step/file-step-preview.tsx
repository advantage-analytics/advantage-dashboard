"use client";

import { FileStepContent } from "@/components/dashboard/matches/new-match-wizard/FileStepContent";
import { VideoRequirementsDialog } from "@/components/dashboard/matches/new-match-wizard/VideoRequirementsDialog";
import type {
  FormData,
  VideoProbeSummary,
} from "@/components/dashboard/matches/new-match-wizard/types";
import {
  evaluateVideoProbe,
  undecodableContainerWarning,
} from "@/lib/services/upload/validators/splitstep-validator";
import type { ValidationResult } from "@/lib/services/upload/types";
import type { VideoProbe } from "@/lib/video/probe";

const noop = () => {};

/** A recording that clears every check; each state varies one field. */
const BASE: VideoProbe = {
  width: 1920,
  height: 1080,
  durationSeconds: 5412,
  fps: 30,
  averageFps: 29.97,
  mimeType: "video/mp4",
  sizeBytes: 3_200_000_000,
};

/** The Gimena v Rosales original: over the upload limit, otherwise fine. */
const OVERSIZE: VideoProbe = {
  ...BASE,
  durationSeconds: 8400,
  fps: 60,
  averageFps: 59.94,
  videoCodec: "avc",
  canConvert: true,
  sizeBytes: 23_000_000_000,
};

/**
 * The 2026-12-08 sign-up who removed two good videos (replay 01a25709…).
 * Pick 2: a 4.1 GB .mov Edge on Windows can't open, so nothing was probed.
 * Pick 3: 7.4 GB, 1 h 12 min, 1080p at a constant 30 fps. Its codec was not
 * logged; HEVC is the only way that file turns the step yellow.
 */
const HER_MP4: VideoProbe = {
  ...BASE,
  durationSeconds: 4300,
  fps: 30,
  averageFps: 30,
  sizeBytes: 7_407_810_000,
  videoCodec: "hvc1",
  canConvert: true,
};
const HER_MOV_RESULT: ValidationResult = {
  success: true,
  warnings: [
    "This browser can't read .mov files, so nothing here could be checked. The requirements still apply — 1920×1080 and at least 30 fps — and Advantage Intelligence can still reject the video after it uploads.",
  ],
};
/** What pick 3 drew before the conversion became a notice. */
const HER_MP4_BEFORE: ValidationResult = {
  success: true,
  warnings: [
    "This video isn't H.264, so it will be converted to 1080p H.264 in this tab before it uploads. Keep the tab open: a full match can take a while.",
  ],
  notes: ["Recorded at 30 fps. 60 fps gives more accurate stats."],
};

/**
 * Every state the file step shows on the video path. The strips carry the
 * validator's own words — the probes are fixed, the verdicts are real.
 */
const STATES: readonly {
  id: string;
  label: string;
  probe: VideoProbe | null;
  result?: ValidationResult;
  fileName?: string;
}[] = [
  {
    id: "her-mov",
    label: "Before (pick 2) — 4.1 GB .mov Edge can't open",
    probe: null,
    result: HER_MOV_RESULT,
    fileName: "match.mov",
  },
  {
    id: "her-mov-fix",
    label: "Now (pick 2) — leads with 'You can continue'",
    probe: null,
    result: {
      success: true,
      warnings: [undecodableContainerWarning(".mov")],
    },
    fileName: "match.mov",
  },
  {
    id: "her-mp4",
    label: "Before (pick 3) — 7.4 GB, 1080p 30 fps, HEVC",
    probe: HER_MP4,
    result: HER_MP4_BEFORE,
  },
  {
    id: "her-mp4-fix",
    label:
      "Now (pick 3) — the validator's own verdict: grey notice, row passes",
    probe: HER_MP4,
  },
  { id: "empty", label: "Before a video is added", probe: null },
  { id: "pass", label: "Passes — 30 fps", probe: BASE },
  {
    id: "sixty",
    label: "Passes — 60 fps",
    probe: { ...BASE, fps: 60, averageFps: 60 },
  },
  {
    id: "dropped-frames",
    label: "Accepted with a grey notice — averages 29.95 fps",
    probe: { ...BASE, averageFps: 29.95 },
  },
  {
    id: "steady-25",
    label: "Accepted with a caution — a steady 25 fps event stream",
    probe: { ...BASE, fps: 25, averageFps: 25 },
  },
  {
    id: "under-25",
    label: "Refused — averages 24.99 fps",
    probe: { ...BASE, fps: 25, averageFps: 24.99 },
  },
  {
    id: "low-fps",
    label: "Refused — 24 fps",
    probe: { ...BASE, fps: 24, averageFps: null },
  },
  {
    id: "low-res",
    label: "Refused — 720p",
    probe: { ...BASE, width: 1280, height: 720 },
  },
  {
    id: "oversize",
    label: "Accepted, compressed before upload — 23 GB, 2 h 20 min at 60 fps",
    probe: OVERSIZE,
  },
  {
    id: "oversize-refused",
    label: "Refused — 23 GB in a browser that can't compress",
    probe: { ...OVERSIZE, canConvert: false },
  },
];

function State({
  id,
  label,
  probe,
  result: fixed,
  fileName = "court-3-saturday.mp4",
}: {
  id: string;
  label: string;
  probe: VideoProbe | null;
  result?: ValidationResult;
  fileName?: string;
}) {
  const result = fixed ?? (probe ? evaluateVideoProbe(probe) : null);
  const accepted = Boolean(result?.success);
  return (
    <section id={id} className="flex flex-col gap-4">
      <h2 className="text-[12px] font-medium text-[var(--ink-600)]">{label}</h2>
      <div className="rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] px-14 py-10">
        <FileStepContent
          kind="processing"
          selectedProvider="splitstep"
          subjectFirstName={null}
          uploadedFile={
            accepted
              ? {
                  name: fileName,
                  size: probe
                    ? `${(probe.sizeBytes / 1e9).toFixed(1)} GB`
                    : "4.1 GB",
                  status: "ready",
                }
              : null
          }
          probe={accepted ? (probe as VideoProbeSummary) : null}
          warnings={accepted ? (result?.warnings ?? []) : []}
          notes={accepted ? (result?.notes ?? []) : []}
          notices={accepted ? (result?.notices ?? []) : []}
          busy={false}
          error={result && !result.success ? (result.error ?? null) : null}
          parsingState={{
            isParsing: false,
            parseError: null,
            parseWarnings: [],
            parseSuccess: false,
          }}
          formData={{} as FormData}
          acceptString=".mp4,.mov,.m4v,.avi,.mkv,.webm"
          isOver={false}
          onDragOver={noop}
          onDragLeave={noop}
          onDrop={noop}
          onFileChange={noop}
          onRemove={noop}
        />
      </div>
    </section>
  );
}

export function FileStepPreview({ dialogOpen }: { dialogOpen: boolean }) {
  return (
    <main className="min-h-screen bg-[var(--surface-page)] px-14 py-10">
      <h1 className="text-[16px] font-medium text-[var(--ink-900)]">
        Upload wizard — the file step
      </h1>
      <p className="mt-1 max-w-[60ch] text-[12px] leading-[1.6] text-[var(--ink-600)]">
        The video path, in each state. Add <code>?dialog=open</code> to see the
        requirements dialog.
      </p>
      {dialogOpen ? (
        <div className="mt-8">
          <VideoRequirementsDialog defaultOpen />
        </div>
      ) : (
        <div className="mt-8 flex max-w-[832px] flex-col gap-10">
          {STATES.map((s) => (
            <State
              key={s.id}
              id={s.id}
              label={s.label}
              probe={s.probe}
              result={s.result}
              fileName={s.fileName}
            />
          ))}
        </div>
      )}
    </main>
  );
}
