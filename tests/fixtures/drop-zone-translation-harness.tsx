import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { FileStepContent } from "@/components/dashboard/matches/new-match-wizard/FileStepContent";
import type { FormData } from "@/components/dashboard/matches/new-match-wizard/types";

/**
 * The new-match wizard's file-step drop zone, with `busy` driven from the
 * spec through `window.setBusy`, so a test can rewrite the zone's DOM the way a browser
 * page translator does and then make React commit the "checking" swap.
 *
 * React errors are parked on `window.reactErrors` (the root's
 * `onUncaughtError` / `onCaughtError`), which is where a commit-phase
 * `removeChild` NotFoundError lands.
 */

interface TranslationHarnessWindow {
  setBusy: (busy: boolean) => void;
  reactErrors: string[];
}

const harness = window as unknown as TranslationHarnessWindow;
const noop = () => {};

function Harness() {
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    harness.setBusy = setBusy;
    document.documentElement.dataset.hydrated = "true";
  }, []);

  return (
    <FileStepContent
      kind="processing"
      selectedProvider={null}
      subjectFirstName={null}
      uploadedFile={null}
      probe={null}
      warnings={[]}
      busy={busy}
      error={null}
      parsingState={{
        isParsing: false,
        parseError: null,
        parseWarnings: [],
        parseSuccess: false,
      }}
      formData={{} as FormData}
      acceptString=".mp4,.mov"
      isOver={false}
      onDragOver={noop}
      onDragLeave={noop}
      onDrop={noop}
      onFileChange={noop}
      onRemove={noop}
    />
  );
}

harness.reactErrors = [];
const record = (error: unknown) =>
  harness.reactErrors.push(String((error as Error)?.message ?? error));
createRoot(document.getElementById("root")!, {
  onUncaughtError: record,
  onCaughtError: record,
}).render(<Harness />);
