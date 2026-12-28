"use client";

import { useState } from "react";
import Link from "next/link";
import { Kbd } from "@/components/ui/kbd";
import { LabelShortcutsDialog } from "@/components/admin/labels/label-shortcuts-dialog";
import { cn } from "@/lib/utils";
import { advButton } from "@/lib/ui/adv-button";
import { CheckMatchList } from "./check-match-list";
import { ConsoleDemo, type Mode } from "./console-demo";
import { CHANGED_KEYS, OLD_GROUPS } from "./new-shortcuts";

export function AdminCleaningPreview() {
  const [mode, setMode] = useState<Mode>("proposed");
  const [sheet, setSheet] = useState<Mode | null>(null);
  return (
    <main className="mx-auto flex w-[1392px] flex-col gap-16 px-14 pt-10 pb-24">
      <header className="flex flex-col gap-2">
        <h1 className="text-display">Admin cleaning</h1>
        <p className="max-w-[72ch] text-[13px] leading-[1.6] text-[var(--ink-600)]">
          The label console with Check match’s court and keys, and a let flag
          for both tools. The game is made up and nothing is saved.{" "}
          <Link
            href="/design/admin-cleaning/console"
            className="text-[var(--blue)] outline-none hover:text-[var(--blue-hover)] focus-visible:shadow-[var(--focus-ring)]"
          >
            Open the built console
          </Link>{" "}
          or{" "}
          <Link
            href="/design/admin-cleaning/check"
            className="text-[var(--blue)] outline-none hover:text-[var(--blue-hover)] focus-visible:shadow-[var(--focus-ring)]"
          >
            Check match
          </Link>
        </p>
      </header>

      <Section
        title="1. Label console"
        note={
          mode === "today"
            ? "As it is now. The court zooms to one half at a time: C switches between hit and landing, X flips the side."
            : "Pick a shot, then click the court. The hitter’s half sets the hit, the other half sets the landing, and the net snaps. Marks can be dragged. Click the frame first to use the keys."
        }
        action={
          <div
            role="group"
            aria-label="Version"
            className="flex shrink-0 gap-0.5 rounded-[var(--radius-button)] bg-[var(--surface-subtle)] p-0.5"
          >
            {(["today", "proposed"] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={mode === value}
                onClick={() => setMode(value)}
                className={cn(
                  "h-8 cursor-pointer rounded-[var(--radius-element)] px-3.5 text-[13px] font-medium outline-none focus-visible:shadow-[var(--focus-ring)]",
                  mode === value
                    ? "bg-[var(--surface-card)] text-[var(--ink-900)]"
                    : "text-[var(--ink-600)] hover:text-[var(--ink-900)]",
                )}
              >
                {value === "today" ? "Today" : "Proposed"}
              </button>
            ))}
          </div>
        }
      >
        <ConsoleDemo key={mode} mode={mode} />
      </Section>

      <Section
        title="2. The let flag in Check match"
        note="Today Check match asks nothing here. The flag is on the point, and the question is under the serve. Only the likely answer is amber."
      >
        <div className="flex gap-10">
          <CheckMatchList mode="today" />
          <CheckMatchList mode="proposed" />
        </div>
      </Section>

      <Section
        title="3. Keys"
        note="These five change in the label console, to match Check match. Every other key stays."
      >
        <div className="flex max-w-[760px] flex-col gap-5">
          <table className="w-full text-left text-[13px] text-[var(--ink-900)]">
            <thead className="text-[12px] text-[var(--ink-600)]">
              <tr className="border-b border-[var(--border-hairline)]">
                <th className="w-28 py-2 font-medium">Key</th>
                <th className="py-2 font-medium">Today</th>
                <th className="py-2 font-medium">Proposed</th>
              </tr>
            </thead>
            <tbody>
              {CHANGED_KEYS.map(({ key, today, next }) => (
                <tr
                  key={key}
                  className="border-b border-[var(--border-hairline)]"
                >
                  <td className="py-2.5">
                    <span className="flex gap-1">
                      {key.split(" ").map((k) => (
                        <Kbd key={k}>{k}</Kbd>
                      ))}
                    </span>
                  </td>
                  <td className="py-2.5 text-[var(--ink-600)]">{today}</td>
                  <td className="py-2.5">{next}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex gap-2">
            <button
              type="button"
              className={advButton("outline")}
              onClick={() => setSheet("today")}
            >
              Open today’s sheet
            </button>
            <button
              type="button"
              className={advButton("outline")}
              onClick={() => setSheet("proposed")}
            >
              Open the proposed sheet
            </button>
          </div>
        </div>
      </Section>
      <LabelShortcutsDialog
        key={sheet ?? "none"}
        open={sheet !== null}
        groups={sheet === "today" ? OLD_GROUPS : undefined}
        onOpenChange={(open) => {
          if (!open) setSheet(null);
        }}
      />
    </main>
  );
}

function Section({
  title,
  note,
  action,
  children,
}: {
  title: string;
  note: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-5">
      <div className="flex items-end justify-between gap-8">
        <div className="flex flex-col gap-1">
          <h2 className="text-title-lg">{title}</h2>
          <p className="max-w-[80ch] text-[13px] leading-[1.6] text-[var(--ink-600)]">
            {note}
          </p>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
