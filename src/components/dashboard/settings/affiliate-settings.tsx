import { CopyLink } from "@/components/dashboard/shared/copy-link";
import {
  SettingsCard,
  SettingsCardFootnote,
  SettingsCardRow,
  SettingsCardTitle,
} from "@/components/dashboard/settings/settings-card";
import type { AffiliateSettingsView } from "@/lib/data/affiliate-settings-view";

/**
 * Settings › Affiliate (board 7): the link with Copy and the code, what they
 * have earned by status, and the players the link brought in — first name
 * and last initial only, and the Payouts card (Stripe Connect, T12).
 */
export function AffiliateSettings({
  view,
  payouts,
}: {
  view: AffiliateSettingsView;
  /** The Payouts card (`AffiliatePayoutsCard`), drawn by the page. */
  payouts?: React.ReactNode;
}) {
  return (
    <div className="flex max-w-[640px] flex-col gap-5">
      <SettingsCard className="gap-3">
        <SettingsCardTitle>Your link</SettingsCardTitle>
        <CopyLink link={view.link} icon />
        <p className="text-[11px] leading-[1.5] text-[var(--ink-600)]">
          Players who sign up with it get 10% off their plan for a year. Or give
          them your code at checkout:{" "}
          <span className="font-medium tracking-[0.4px] text-[var(--ink-900)]">
            {view.code}
          </span>
          . Say you&apos;re paid when you share it.
        </p>
      </SettingsCard>

      <SettingsCard className="pb-2">
        <SettingsCardTitle
          className="pb-3"
          trailing={
            <span className="text-[11px] text-[var(--ink-600)]">
              {view.rateLine}
            </span>
          }
        >
          Earnings
        </SettingsCardTitle>
        {view.earningsEmpty ? (
          <p
            data-empty="earnings"
            className="border-t border-[var(--border-hairline)] py-3 text-[11px] text-[var(--ink-600)]"
          >
            Nothing earned yet. Each paid invoice from a player you brought in
            adds here.
          </p>
        ) : (
          view.figures.map((figure) => (
            <SettingsCardRow
              key={figure.label}
              label={figure.label}
              description={figure.detail}
              control={
                <span className="text-[13px] text-[var(--ink-900)] tabular-nums">
                  {figure.amount}
                </span>
              }
            />
          ))
        )}
        {view.scheduled && (
          <p className="border-t border-[var(--border-hairline)] py-3 text-[11px] leading-[1.5] text-[var(--ink-900)]">
            {view.scheduled}
          </p>
        )}
        {view.tierNote && (
          <p className="border-t border-[var(--border-hairline)] pt-3 pb-1.5 text-[11px] leading-[1.5] text-[var(--ink-600)]">
            {view.tierNote}
          </p>
        )}
      </SettingsCard>

      {payouts}

      <SettingsCard className="gap-2">
        <SettingsCardTitle
          className="pb-1"
          trailing={
            <span className="text-[11px] text-[var(--ink-600)]">
              {view.playersLine}
            </span>
          }
        >
          Players
        </SettingsCardTitle>
        {view.players.length === 0 ? (
          <p
            data-empty="players"
            className="border-t border-[var(--border-hairline)] pt-3 text-[11px] text-[var(--ink-600)]"
          >
            No players yet. Anyone who signs up with your link or code shows
            here.
          </p>
        ) : (
          <table className="w-full text-left text-[12px]">
            <thead>
              <tr className="eyebrow-sm text-[var(--ink-500)]">
                <th className="pb-2 font-normal">Player</th>
                <th className="pb-2 font-normal">Plan</th>
                <th className="pb-2 font-normal">First paid</th>
                <th className="pb-2 text-right font-normal">You earned</th>
              </tr>
            </thead>
            <tbody>
              {view.players.map((player) => (
                <tr
                  key={player.id}
                  className="border-t border-[var(--border-hairline)] text-[var(--ink-900)]"
                >
                  <td className="py-2.5 font-medium">{player.name}</td>
                  <td className="py-2.5 text-[var(--ink-600)]">
                    {player.plan}
                  </td>
                  <td className="py-2.5 text-[var(--ink-600)] tabular-nums">
                    {player.firstPaid}
                  </td>
                  <td className="py-2.5 text-right tabular-nums">
                    {player.earned}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <SettingsCardFootnote className="mt-1">
          Names show as first name and last initial. You never see their matches
          or details.
        </SettingsCardFootnote>
      </SettingsCard>
    </div>
  );
}
