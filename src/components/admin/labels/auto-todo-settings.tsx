"use client";

import { useState, useTransition } from "react";
import {
  excludeAutoTodoWorkspaceAction,
  includeAutoTodoWorkspaceAction,
  setAutoTodoEnabledAction,
} from "@/app/admin/labels/actions";
import type { AutoTodoPanel as AutoTodoPanelData } from "@/lib/data/label-queue-server";
import { actionRejected } from "@/lib/ui/action-rejected";
import { AdvSwitch } from "@/components/ui/adv-switch";
import { LaneEmpty } from "@/components/label/label-board";
import { MenuSelect, type MenuOption } from "@/components/ui/menu-select";

/**
 * Admin › Labels, above "Not in To do": whether analysed matches go into the
 * labellers' To do by themselves, and which workspaces never do.
 *
 * `AutoTodoSettings` draws it from props (also on `/design/labels-auto`);
 * `AutoTodoPanel` is the live one, saving through the admin's actions
 * (`auto-todo-session.ts`) and refreshing the page.
 *
 * With the switch on, a match enters To do when its results land, under the
 * same rules an admin's Add already follows (video to label, not a test
 * account, from `PLANS_BEGIN` analysed on a paid plan), unless its workspace
 * is listed here. A listed workspace's matches wait in "Not in To do", where
 * an admin can still add one by hand.
 */

export interface AutoTodoExclusion {
  /** `program:<id>` or `user:<id>`. */
  key: string;
  name: string;
  kind: "team" | "personal";
}

/** The live panel on Admin › Labels: the settings card, saved as it changes. */
export function AutoTodoPanel({ panel }: { panel: AutoTodoPanelData }) {
  const [enabled, setEnabled] = useState(panel.enabled);
  // Follow the server's value when a refresh brings a different one (another
  // admin's change), the render-time way rather than in an effect.
  const [shown, setShown] = useState(panel.enabled);
  if (panel.enabled !== shown) {
    setShown(panel.enabled);
    setEnabled(panel.enabled);
  }
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function save(
    write: () => Promise<{ ok: true } | { error: string }>,
    undo?: () => void,
  ) {
    setError(null);
    startTransition(async () => {
      const result = await write().catch(actionRejected);
      if ("error" in result) {
        undo?.();
        setError(result.error);
        return;
      }
      // No `router.refresh()`: the action revalidates this page, so its answer
      // already carries the fresh render.
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <AutoTodoSettings
        enabled={enabled}
        onEnabledChange={(next) => {
          setEnabled(next);
          save(
            () => setAutoTodoEnabledAction(next),
            () => setEnabled(!next),
          );
        }}
        exclusions={panel.exclusions}
        candidates={panel.options}
        onExclude={(key) => save(() => excludeAutoTodoWorkspaceAction(key))}
        onInclude={(key) => save(() => includeAutoTodoWorkspaceAction(key))}
      />
      {error ? (
        <p role="alert" className="text-[12px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function AutoTodoSettings({
  enabled,
  onEnabledChange,
  exclusions,
  candidates,
  onExclude,
  onInclude,
}: {
  enabled: boolean;
  onEnabledChange: (next: boolean) => void;
  exclusions: readonly AutoTodoExclusion[];
  /** Workspaces not yet listed, for the picker. */
  candidates: readonly AutoTodoExclusion[];
  onExclude: (key: string) => void;
  onInclude: (key: string) => void;
}) {
  const options: MenuOption<string>[] = candidates.map((c) => ({
    value: c.key,
    label: c.name,
  }));

  return (
    <section
      aria-labelledby="admin-labels-auto-todo"
      className="flex flex-col gap-3"
    >
      <div>
        <h2
          id="admin-labels-auto-todo"
          className="m-0 text-[13px] font-semibold text-[var(--ink-900)]"
        >
          Automatic To do
        </h2>
        <p className="mt-1 text-[13px] text-[var(--ink-700)]">
          Who decides what the labellers check: you, match by match, or every
          upload as its results land.
        </p>
      </div>

      <div className="rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] shadow-[var(--shadow-card)]">
        <div className="flex items-start justify-between gap-6 px-4 py-4">
          <div className="min-w-0">
            <p className="m-0 text-[13px] font-medium text-[var(--ink-900)]">
              Add every analysed match to To do
            </p>
            <p className="mt-1 max-w-[64ch] text-[12px] leading-[1.5] text-[var(--ink-600)]">
              {enabled
                ? "On. When a match's results land it goes straight into To do, due 36 h later. Each labeller gets an email, and the player's analysis email says a check is coming."
                : "Off. Matches wait in Not in To do until you add them."}
            </p>
          </div>
          <AdvSwitch
            checked={enabled}
            onCheckedChange={onEnabledChange}
            label="Add every analysed match to To do"
          />
        </div>

        <div className="border-t border-[var(--border-hairline)] px-4 py-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="m-0 text-[13px] font-medium text-[var(--ink-900)]">
                Never added automatically
              </p>
              <p className="mt-1 max-w-[64ch] text-[12px] leading-[1.5] text-[var(--ink-600)]">
                Matches from these teams and players stay in Not in To do. You
                can still add one by hand.
              </p>
            </div>
            <MenuSelect
              label="Leave a workspace out"
              value={undefined}
              placeholder="Leave a workspace out"
              options={options}
              onChange={onExclude}
              disabled={options.length === 0}
              align="end"
              scroll
            />
          </div>

          <div className="mt-3">
            {exclusions.length === 0 ? (
              <LaneEmpty>Every team and player is included.</LaneEmpty>
            ) : (
              <ul
                aria-label="Workspaces never added automatically"
                className="m-0 flex list-none flex-col p-0"
              >
                {exclusions.map((row) => (
                  <li
                    key={row.key}
                    className="group flex h-11 items-center gap-4 border-t border-[var(--border-hairline)] px-1 first:border-t-0"
                  >
                    <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--ink-900)]">
                      {row.name}
                    </span>
                    <span className="w-[72px] text-[12px] text-[var(--ink-600)]">
                      {row.kind === "team" ? "Team" : "Personal"}
                    </span>
                    <button
                      type="button"
                      onClick={() => onInclude(row.key)}
                      aria-label={`Include ${row.name} again`}
                      className="h-7 rounded-[var(--radius-button)] px-2.5 text-[12px] font-medium text-[var(--ink-700)] opacity-0 transition-[opacity,color,background-color] duration-200 outline-none group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)] focus-visible:opacity-100 focus-visible:shadow-[var(--focus-ring)]"
                    >
                      Include again
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      <p className="text-[12px] text-[var(--ink-600)]">
        Turning it on adds matches analysed from then on; older ones stay below.
        Test accounts are always left out, and from January 1 only matches
        analysed on a paid plan are added. Labellers can claim a match only once
        its results are in.
      </p>
    </section>
  );
}
