"use client";

import { useSearchParams } from "next/navigation";
import { providerForRecordingSource } from "@/app/onboarding/answers";
import { useOptionalWorkspace } from "@/components/dashboard/workspace-provider";
import { resolveStartingProvider } from "@/components/dashboard/matches/new-match-wizard/resolve-starting-provider";
import { providerKindOrNull } from "@/lib/services/upload/providers";
import { canUploadForProgram } from "@/lib/workspace/types";
import { UploadWizardPending } from "./upload-wizard-pending";

/**
 * `/dashboard/matches/new` before the wizard lands, at the source it will open
 * on: an import runs three steps and carries a note under Source, a video runs
 * four and carries none. Decided by the wizard's own rule
 * (`resolveStartingProvider`) from what is known here: the link's `?source=`
 * and the viewer's onboarding answer. Storage is left out, as the wizard leaves
 * it out of its own first paint (`firstPaintProvider`).
 *
 * A resumed draft or a match being filled brings its own source, which only the
 * server has read, so those keep the default. The first two rows end in what
 * the viewer's workspaces give them (`SourceStepContent`).
 */
export function NewMatchPending() {
  const params = useSearchParams();
  const workspace = useOptionalWorkspace();
  const brings = params.has("draft") || params.has("match");
  const provider = brings
    ? null
    : resolveStartingProvider({
        linked: params.get("source"),
        stored: null,
        preferred: providerForRecordingSource(
          workspace?.viewer.recordingSource,
        ),
      });
  const kind = provider ? providerKindOrNull(provider) : null;
  return (
    <UploadWizardPending
      pinned={false}
      kind={kind ?? undefined}
      switchable={(workspace?.available.length ?? 0) > 1}
      forEnd={
        workspace?.active.kind === "team"
          ? "menu"
          : workspace?.available.some(canUploadForProgram)
            ? "teammate"
            : null
      }
    />
  );
}
