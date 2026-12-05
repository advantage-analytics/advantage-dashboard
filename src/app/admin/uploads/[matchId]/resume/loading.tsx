import {
  PendingBar,
  PendingFrame,
} from "@/components/dashboard/loading/pending";
import { StepIndicator } from "@/components/dashboard/matches/new-match-wizard/StepIndicator";
import { CONTENT_CLS } from "@/components/dashboard/matches/new-match-wizard/styles";
import { STEP_CONFIG_PROCESSING } from "@/components/dashboard/matches/new-match-wizard/types";

/** The file step's shell and drop zone; the match it names is bars. */
export default function AdminResumeUploadLoading() {
  return (
    <main className="min-w-0 flex-1">
      <PendingFrame label="upload wizard" pulse={false}>
        <div className="flex min-h-[calc(100dvh-44px)] flex-col">
          <StepIndicator currentStep={0} totalSteps={1} />
          <div className={`${CONTENT_CLS} pt-16 pb-24`}>
            <div className="flex flex-col gap-3">
              <span className="eyebrow">Step 1 of 1</span>
              <h1 className="max-w-[560px] text-[30px] leading-[1.15] font-light tracking-[-0.3px] text-[var(--ink-900)]">
                {STEP_CONFIG_PROCESSING.file?.title}
              </h1>
              <span className="flex h-10 max-w-[480px] flex-col justify-around">
                <PendingBar className="h-2.5 w-full" />
                <PendingBar className="h-2.5 w-2/3" />
              </span>
            </div>
            <PendingBar className="mt-[52px] h-[280px] w-full rounded-[var(--radius-card)]" />
          </div>
          <div className="sticky bottom-0 z-10 mt-auto border-t border-[var(--border-hairline)] bg-white">
            <div className={`${CONTENT_CLS} flex h-16 items-center gap-4`}>
              <PendingBar className="h-3 w-10" />
              <div className="flex-1" />
              <PendingBar className="h-9 w-[112px] rounded-[6px]" />
            </div>
          </div>
        </div>
      </PendingFrame>
    </main>
  );
}
