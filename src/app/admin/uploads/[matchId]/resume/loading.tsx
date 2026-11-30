import {
  PendingBar,
  PendingRegion,
} from "@/components/dashboard/loading/pending";
import { PAGE_STEPPER_TITLE } from "@/components/dashboard/matches/match-line";

/** The resume page's own column and title; the match and its trim are bars. */
export default function AdminResumeUploadLoading() {
  return (
    <main className="flex min-w-0 flex-1 flex-col">
      <div className="mx-auto flex w-full max-w-[488px] flex-col gap-2 px-6 pt-[clamp(64px,18vh,176px)] pb-24">
        <h1 className={PAGE_STEPPER_TITLE}>Upload the video again</h1>
        <PendingRegion
          label="the match to upload"
          innerClassName="flex flex-col"
        >
          <PendingBar className="my-[3px] h-3.5 w-64" />
          <PendingBar className="mt-7 h-3.5 w-full" />
          <PendingBar className="mt-1.5 h-3.5 w-full" />
          <PendingBar className="mt-1.5 h-3.5 w-24" />
          <PendingBar className="mt-9 h-9 w-[119px] rounded-[var(--radius-button)]" />
        </PendingRegion>
      </div>
    </main>
  );
}
