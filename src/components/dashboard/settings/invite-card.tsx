import { CopyLink } from "@/components/dashboard/shared/copy-link";
import {
  SettingsCard,
  SettingsCardTitle,
} from "@/components/dashboard/settings/settings-card";
import { StatePill } from "@/components/ui/state-pill";
import { INVITE_REWARD_HOURS } from "@/lib/billing/plans";
import type { InviteCardView } from "@/lib/data/invite-view";

/**
 * Settings › Plan's last card (board 3, personal workspace only): the
 * player's invite link with Copy, their code, and the friends who signed up
 * with it. The inviter earns verified hours once the friend's first payment clears.
 */
export function InviteCard({ view }: { view: InviteCardView }) {
  return (
    <SettingsCard className="gap-4 bg-[var(--surface-card)]">
      <div className="flex flex-col gap-1">
        <SettingsCardTitle
          trailing={
            view.earned ? (
              <span className="text-[11px] text-[var(--ink-600)]">
                {view.earned}
              </span>
            ) : undefined
          }
        >
          Invite a player
        </SettingsCardTitle>
        <span className="text-[12px] leading-[1.5] text-[var(--ink-600)]">
          You get {INVITE_REWARD_HOURS} verified hours when they subscribe.
        </span>
      </div>

      <div className="flex flex-col gap-2">
        <CopyLink link={view.link} icon />
        <span className="text-[11px] text-[var(--ink-600)]">
          Or tell them your code at checkout:{" "}
          <span className="font-medium tracking-[0.4px] text-[var(--ink-900)]">
            {view.code}
          </span>
        </span>
      </div>

      {view.invites.length === 0 ? (
        <p
          data-empty="invites"
          className="border-t border-[var(--border-hairline)] pt-3 text-[11px] text-[var(--ink-600)]"
        >
          People who sign up with your link show here.
        </p>
      ) : (
        <div className="flex flex-col">
          <div className="flex justify-between pb-2">
            <span className="eyebrow-sm">Invites</span>
            <span className="text-[11px] text-[var(--ink-600)] tabular-nums">
              {view.invites.length}
            </span>
          </div>
          {view.invites.map((invite) => (
            <div
              key={invite.id}
              className="flex items-center gap-3 border-t border-[var(--border-hairline)] py-2.5 last:border-b"
            >
              <span
                aria-hidden="true"
                className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[var(--surface-subtle)] text-[10px] font-medium text-[var(--ink-700)]"
              >
                {invite.initials}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-[12px] font-medium text-[var(--ink-900)]">
                  {invite.name}
                </span>
                <span className="truncate text-[11px] text-[var(--ink-600)]">
                  {invite.line}
                </span>
              </div>
              <StatePill className="shrink-0">{invite.status}</StatePill>
            </div>
          ))}
        </div>
      )}

      {view.invites.length > 0 && (
        <span className="text-[11px] leading-[1.5] text-[var(--ink-600)]">
          An invite counts once they subscribe to Player or Player Verified.
          Free sign-ups don&apos;t earn an hour.
        </span>
      )}
    </SettingsCard>
  );
}
