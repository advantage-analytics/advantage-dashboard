import Link from "next/link";

import { VerifiedMark } from "@/components/dashboard/matches/verified-mark";
import { OutArrow } from "@/components/ui/out-arrow";
import {
  SettingsCard,
  SettingsCardTitle,
} from "@/components/dashboard/settings/settings-card";
import type { VideoHoursSplit } from "@/lib/billing/video-hours-view";
import { TEXT_ACTION_CLASS } from "@/lib/ui/text-action";

/**
 * Settings › Plan's Video hours card, layout D (`buildVideoHours()`): the
 * plan's own kind of hours leads with a figure, a meter and the reset day;
 * the other kind is one quiet row under a hairline. Never one summed figure.
 */
export function VideoHoursCard({
  hours,
  usageHref,
}: {
  hours: VideoHoursSplit;
  usageHref: string;
}) {
  const { lead, other } = hours;
  // The plan's month in the lead colour, its extra hours lighter after it.
  const planFill = lead.verified ? "var(--blue)" : "var(--viz-you-mid)";
  const extraFill = lead.verified
    ? "var(--viz-you-mid)"
    : "var(--viz-you-light)";
  return (
    <SettingsCard className="gap-4 bg-[var(--surface-card)]">
      <SettingsCardTitle
        trailing={
          <Link href={usageHref} className={TEXT_ACTION_CLASS}>
            See usage
            <OutArrow />
          </Link>
        }
      >
        Video hours
      </SettingsCardTitle>

      <div className="flex flex-col gap-2.5">
        <div className="flex items-baseline justify-between gap-4">
          <div className="flex items-baseline gap-1.5">
            <span className="text-title-lg text-[var(--ink-900)] tabular-nums">
              {lead.total}
            </span>
            <span className="text-[12px] text-[var(--ink-600)]">
              {lead.unit}
            </span>
            {lead.verified && <VerifiedMark size={14} />}
          </div>
          {lead.note && (
            <span className="shrink-0 text-[12px] text-[var(--ink-500)]">
              {lead.note}
            </span>
          )}
        </div>
        <div
          aria-hidden="true"
          className="flex h-1.5 w-full gap-[2px] overflow-hidden rounded-full bg-[var(--ink-100)]"
        >
          {lead.meterOf > 0 &&
            lead.meter
              .filter((part) => part.seconds > 0)
              .map((part, index) => (
                <div
                  key={index}
                  className="h-full first:rounded-l-full last:rounded-r-full"
                  style={{
                    width: `${(part.seconds / lead.meterOf) * 100}%`,
                    background: part.part === "plan" ? planFill : extraFill,
                  }}
                />
              ))}
        </div>
        <span className="text-[12px] leading-[1.5] text-[var(--ink-600)] tabular-nums">
          {lead.line}
        </span>
      </div>

      {other &&
        ("empty" in other ? (
          <div className="flex items-center gap-2 border-t border-[var(--border-hairline)] pt-3.5 text-[12px] text-[var(--ink-600)]">
            <VerifiedMark size={14} />
            {other.empty}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5 border-t border-[var(--border-hairline)] pt-3.5 text-[12px]">
            <div className="flex items-center justify-between gap-4">
              <span className="flex min-w-0 items-center gap-2">
                {other.verified && <VerifiedMark size={14} />}
                <span className="shrink-0 font-medium text-[var(--ink-900)] tabular-nums">
                  {other.total}
                </span>
                {other.sources.length === 1 && (
                  <span className="truncate text-[var(--ink-600)]">
                    {other.sources[0].label} · {other.sources[0].until}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-[var(--ink-500)]">
                {other.note}
              </span>
            </div>
            {other.sources.length > 1 && (
              <ul
                className={`flex flex-col gap-1 ${other.verified ? "pl-[22px]" : ""}`}
              >
                {other.sources.map((source, index) => (
                  <li key={index} className="flex gap-2 text-[var(--ink-600)]">
                    <span className="w-10 shrink-0 text-[var(--ink-900)] tabular-nums">
                      {source.left}
                    </span>
                    <span>
                      {source.label} · {source.until}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
    </SettingsCard>
  );
}
