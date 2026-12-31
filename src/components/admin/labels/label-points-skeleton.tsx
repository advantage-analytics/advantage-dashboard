import {
  PendingBar,
  PendingRegion,
} from "@/components/dashboard/loading/pending";
import { COURT_BODY, COURT_FRAME, COURT_HEAD } from "./court-frame";
import {
  COURT_DRAWN_RATIO,
  COURT_LENGTH,
  DOUBLES_HALF_WIDTH,
  fromCourt,
} from "./court-geometry";
import { BLACK_VIDEO_WIDTH, RAIL_DEFAULT_PX } from "./label-layout";

/** Where the doubles court sits in the court's box, in percent. */
const FAR_LEFT = fromCourt({ x: -DOUBLES_HALF_WIDTH, y: COURT_LENGTH });
const NEAR_RIGHT = fromCourt({ x: DOUBLES_HALF_WIDTH, y: 0 });
const LINES = {
  left: `${FAR_LEFT.sx}%`,
  top: `${FAR_LEFT.sy}%`,
  width: `${NEAR_RIGHT.sx - FAR_LEFT.sx}%`,
  height: `${NEAR_RIGHT.sy - FAR_LEFT.sy}%`,
};

/** The depths drawn behind each baseline (`WHOLE_GUIDES`, label-court.tsx). */
const GUIDES = [2, 4].flatMap((metres) =>
  [COURT_LENGTH + metres, -metres].map((y) => ({
    metres,
    top: `${fromCourt({ x: 0, y }).sy}%`,
  })),
);

/** More rows than a tall window shows: the list runs to its foot and clips. */
const ROWS = 30;

/**
 * The console before it mounts, as it opens on a match's points: its black
 * full screen (`LabelBlackView`), with the film and its transport across the
 * top of the stage, the point's name and the upright court beneath
 * (`LabelCourtPanel`), and the points rail at its default width — the 46px
 * header on its hairline, a game band, the 52px point rows, then the 56px
 * footer (`label-black-rail.tsx`, `label-black-point-row.tsx`).
 */
export function LabelPointsSkeleton({
  labeller = false,
}: {
  /** On `/label`, where the header names the key for the next point. */
  labeller?: boolean;
}) {
  return (
    <div
      data-label-session-loading=""
      className="fixed inset-0 z-50 flex bg-black text-white"
    >
      <PendingRegion
        label="the match"
        className="[container-type:size] flex min-h-0 min-w-0 flex-1 flex-col"
        innerClassName="flex h-full min-h-0 flex-col"
      >
        <div
          className="relative mx-auto aspect-video max-w-full shrink-0 overflow-hidden"
          style={{ width: BLACK_VIDEO_WIDTH }}
        >
          <PendingBar tone="dark" className="h-full w-full rounded-none" />
          <div className="absolute inset-x-0 bottom-0 flex flex-col px-4 pb-1.5">
            <div className="flex items-center gap-3.5">
              <PendingBar tone="dark" className="h-3 w-28" />
              <span className="flex-1" />
              <PendingBar tone="dark" className="size-3.5" />
              <PendingBar tone="dark" className="size-3.5" />
            </div>
            <PendingBar tone="dark" className="mt-4 h-0.5 w-full" />
            <div className="mt-2 flex h-11 items-center gap-4">
              <PendingBar tone="dark" className="size-4" />
              <PendingBar tone="dark" className="size-4" />
              <PendingBar tone="dark" className="size-4" />
              <PendingBar tone="dark" className="h-2.5 w-24" />
              <span className="flex-1" />
              <PendingBar tone="dark" className="h-3 w-28" />
            </div>
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col px-6 pt-3 pb-4">
          <div className={COURT_FRAME}>
            <div className={COURT_HEAD}>
              <PendingBar tone="dark" className="h-3 w-12" />
            </div>
            <div
              className={`[container-type:size] flex items-center justify-center overflow-hidden ${COURT_BODY}`}
            >
              <div
                className="relative"
                style={{
                  width: `min(100cqw, calc(100cqh * ${COURT_DRAWN_RATIO.toFixed(4)}))`,
                  aspectRatio: COURT_DRAWN_RATIO.toFixed(4),
                }}
              >
                {GUIDES.map((guide) => (
                  <span
                    key={guide.top}
                    data-court-guide-pending=""
                    className="absolute inset-x-0 flex h-0 items-center gap-1.5"
                    style={{ top: guide.top }}
                  >
                    <PendingBar tone="dark" className="h-2 w-[18px]" />
                    <span className="h-0 flex-1 border-t border-dashed border-white/20" />
                  </span>
                ))}
                <div data-court-pending="" className="absolute" style={LINES}>
                  <PendingBar
                    tone="dark"
                    className="h-full w-full rounded-none"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </PendingRegion>

      <PendingRegion
        label="the points"
        className="hidden shrink-0 bg-[var(--surface-dark)] shadow-[inset_1px_0_0_rgba(255,255,255,0.1)] md:block"
        innerClassName="flex h-full flex-col overflow-hidden"
      >
        <div
          style={{ width: RAIL_DEFAULT_PX }}
          className="flex h-[46px] shrink-0 items-center gap-[10px] pr-[10px] pl-[14px] shadow-[inset_0_-1px_0_color-mix(in_oklab,var(--color-white)_8%,transparent)]"
        >
          <PendingBar tone="dark" className="h-3 w-14" />
          {/* A match being checked, which is what this opens on most: the flag
              counts, then Undo, Redo, the shortcuts, the ⋯ and the points
              checked. A labeller has the key for the next point where an admin
              has the errors to mark. A published match drops Undo and Redo,
              which moves nothing after them. */}
          {Array.from({ length: labeller ? 2 : 3 }, (_, i) => (
            <span
              key={i}
              data-flag-count-pending=""
              className="flex w-[30px] shrink-0 justify-center"
            >
              <PendingBar tone="dark" className="h-2.5 w-[21px]" />
            </span>
          ))}
          {labeller ? (
            <PendingBar tone="dark" className="h-2.5 w-[84px] shrink-0" />
          ) : null}
          <span className="flex-1" />
          {Array.from({ length: 4 }, (_, i) => (
            <span
              key={i}
              data-header-button-pending=""
              className="flex size-[26px] shrink-0 items-center justify-center"
            >
              <PendingBar tone="dark" className="size-3.5" />
            </span>
          ))}
          {/* The width the count keeps (`label-black-rail.tsx`). */}
          <span className="flex w-[54px] shrink-0 justify-end">
            <PendingBar tone="dark" className="h-2.5 w-[42px]" />
          </span>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden">
          {/* A published match's game starts with its name; one being checked
              has a grip first and the name 32px further in. The bar spans
              both, so neither starts outside it. */}
          <div className="flex h-[33px] shrink-0 items-center px-[14px] pt-2">
            <PendingBar tone="dark" className="h-2 w-32" />
            <span className="flex-1" />
            <PendingBar tone="dark" className="h-2 w-40" />
          </div>
          {Array.from({ length: ROWS }, (_, i) => (
            <div
              key={i}
              className="grid h-[52px] shrink-0 grid-cols-[22px_30px_minmax(0,1fr)_auto_52px_22px] items-center gap-x-[10px] px-[14px]"
            >
              <PendingBar tone="dark" className="h-2 w-2" />
              <PendingBar tone="dark" className="size-[30px] rounded-[6px]" />
              <span className="flex flex-col gap-2">
                <PendingBar tone="dark" className="h-2.5 w-44" />
                <PendingBar tone="dark" className="h-2 w-52" />
              </span>
              <span />
              <PendingBar tone="dark" className="ml-auto h-2.5 w-7" />
              <PendingBar tone="dark" className="mx-auto size-3" />
            </div>
          ))}
        </div>
        {/* The arrow keys (`MoveKeys`, label-black-rail.tsx), the way out, then
            Publish. */}
        <div
          data-label-footer-pending=""
          className="@container flex h-14 shrink-0 items-center justify-end gap-2 pr-3 pl-[14px] shadow-[inset_0_1px_0_color-mix(in_oklab,var(--color-white)_10%,transparent)]"
        >
          <span
            data-move-keys-pending=""
            className="mr-2 hidden shrink-0 items-center gap-4 @min-[480px]:inline-flex"
          >
            <PendingBar tone="dark" className="h-2.5 w-[62px]" />
            <PendingBar tone="dark" className="h-2.5 w-[65px]" />
          </span>
          <span className="px-2.5">
            <PendingBar tone="dark" className="h-2.5 w-16" />
          </span>
          <PendingBar
            tone="dark"
            className="h-8 w-[68px] rounded-[var(--radius-button)]"
          />
        </div>
      </PendingRegion>
    </div>
  );
}
