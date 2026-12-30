import type { ReactNode } from "react";
import { shortcutGroupsFor } from "@/components/admin/labels/label-shortcuts";
import { KeyChips } from "@/components/ui/kbd";
import { KeyWords } from "@/components/ui/key-names";
import {
  GUIDE_CHANGE_GROUPS,
  GUIDE_QUESTION_GROUPS,
  GUIDE_RULES,
  GUIDE_SECTIONS,
  GUIDE_STEPS,
  GUIDE_VERSION,
} from "@/lib/labels/guide-content";
import { cn } from "@/lib/utils";
import { LabelGuideQuestion } from "./label-guide-question";

/**
 * The body of `/label/guide`, its words in guide-content.ts: what to do first,
 * the console's own questions drawn as they look there, then a lookup for
 * everything else, with a contents list that stays beside it.
 *
 * Shortcuts is `LABEL_SHORTCUT_GROUPS`, the list the console's shortcut sheet
 * reads, never a copy of it.
 *
 * No hooks, so it renders on the server and in the offline spec alike. It
 * links only to its own anchors: a labeller has nowhere else to go.
 */

const PROSE = "text-[13px] leading-[1.65] text-[var(--ink-700)]";
const SUBHEADING = "text-[14px] font-medium text-[var(--ink-900)]";
const HAIRLINE = "border-[var(--border-hairline)]";

/** "2026-12-24" as "Dec 24, 2026". */
const VERSION_DAY = new Date(`${GUIDE_VERSION}T00:00:00Z`).toLocaleDateString(
  "en-US",
  { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" },
);

/** A sentence, its `{⌘ enter}` drawn as the keys. */
function Words({ children }: { children: string }) {
  return children.split(/\{([^}]+)\}/).map((part, i) =>
    i % 2 === 0 ? (
      part
    ) : (
      <span
        key={i}
        data-guide-inline-keys={part}
        className="mx-0.5 -my-1 inline-flex items-center gap-1 align-middle"
      >
        <KeyChips keys={part.split(" ")} />
      </span>
    ),
  );
}

function Section({
  section,
  children,
}: {
  section: { id: string; heading: string; intro: string | null };
  children?: ReactNode;
}) {
  return (
    <section
      id={section.id}
      aria-labelledby={`${section.id}-heading`}
      className="scroll-mt-[72px]"
    >
      <h2 id={`${section.id}-heading`} className="text-title-lg">
        {section.heading}
      </h2>
      {section.intro ? (
        <p className={cn(PROSE, "mt-2")}>
          <Words>{section.intro}</Words>
        </p>
      ) : null}
      {children ? <div className="mt-5">{children}</div> : null}
    </section>
  );
}

function Steps() {
  return (
    <ol className="flex flex-col">
      {GUIDE_STEPS.map((step, i) => (
        <li
          key={step.title}
          className={cn(
            "grid grid-cols-[28px_minmax(0,1fr)] border-t py-3.5",
            HAIRLINE,
          )}
        >
          <span
            aria-hidden="true"
            className="pt-px text-[13px] text-[var(--ink-500)] tabular-nums"
          >
            {i + 1}
          </span>
          <div>
            <h3 className={SUBHEADING}>{step.title}</h3>
            <p className={cn(PROSE, "mt-0.5")}>
              <Words>{step.body}</Words>
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}

function Rules() {
  return (
    <ul className="flex flex-col">
      {GUIDE_RULES.map((rule) => (
        <li
          key={rule}
          className={cn(
            "border-t py-3 text-[14px] text-[var(--ink-900)]",
            HAIRLINE,
          )}
        >
          {rule}
        </li>
      ))}
    </ul>
  );
}

function Questions() {
  return (
    <div className="flex flex-col gap-9">
      {GUIDE_QUESTION_GROUPS.map((group) => (
        <div key={group.heading}>
          <h3 className={SUBHEADING}>{group.heading}</h3>
          <ul className="mt-3 flex flex-col gap-5">
            {group.items.map((question) => (
              <li key={question.title}>
                <LabelGuideQuestion question={question} />
                <p className={cn(PROSE, "mt-2")}>{question.means}</p>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function Changes() {
  return (
    <div className="flex flex-col gap-9">
      {GUIDE_CHANGE_GROUPS.map((group) => (
        <div key={group.heading}>
          <div className="flex items-baseline justify-between gap-4 pb-2.5">
            <h3 className={SUBHEADING}>{group.heading}</h3>
            <p className="text-[12px] text-[var(--ink-600)]">{group.where}</p>
          </div>
          <dl>
            {group.rows.map((row) => (
              <div
                key={row.want}
                className={cn(
                  "flex min-h-10 items-center justify-between gap-6 border-t py-1.5 text-[13px]",
                  HAIRLINE,
                )}
              >
                <dt className="text-[var(--ink-700)]">{row.want}</dt>
                <dd className="flex shrink-0 items-center gap-1 text-[var(--ink-900)]">
                  {row.keys ? (
                    <KeyChips keys={row.keys.split(" ")} />
                  ) : (
                    (row.menu ?? row.how)
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </div>
  );
}

function Shortcuts() {
  return (
    <div className="flex flex-col gap-9">
      {shortcutGroupsFor("labeller").map((group) => (
        <div key={group.label} data-guide-shortcut-group={group.label}>
          <h3 className={cn(SUBHEADING, "pb-2.5")}>{group.label}</h3>
          <dl className="gap-x-10 sm:columns-2">
            {group.items.map((shortcut) => (
              <div
                key={shortcut.action}
                data-guide-keys={shortcut.keys.join("")}
                className={cn(
                  "flex break-inside-avoid items-start justify-between gap-4 border-t py-2",
                  HAIRLINE,
                )}
              >
                <dt className="min-w-0 text-[12px] leading-6 text-[var(--ink-900)]">
                  {shortcut.action}
                  {shortcut.note ? (
                    <span className="block text-[11px] leading-[1.5] text-[var(--ink-600)]">
                      <KeyWords>{shortcut.note}</KeyWords>
                    </span>
                  ) : null}
                </dt>
                <dd className="flex shrink-0 items-center gap-1">
                  <KeyChips keys={shortcut.keys} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </div>
  );
}

export function LabelGuide() {
  return (
    <div className="grid gap-x-16 gap-y-8 lg:grid-cols-[148px_minmax(0,660px)]">
      <nav
        aria-label="On this page"
        className="self-start lg:sticky lg:top-[72px]"
      >
        <ul className="flex flex-wrap gap-x-5 gap-y-0.5 text-[13px] lg:flex-col">
          {Object.values(GUIDE_SECTIONS).map(({ id, heading }) => (
            <li key={id}>
              <a
                href={`#${id}`}
                className="block rounded-[var(--radius-button)] py-1 text-[var(--ink-600)] transition-colors duration-[var(--duration-hover)] hover:text-[var(--ink-900)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
              >
                {heading}
              </a>
            </li>
          ))}
        </ul>
        <p
          data-guide-version={GUIDE_VERSION}
          className="mt-4 text-[11px] text-[var(--ink-500)] tabular-nums"
        >
          {`Updated ${VERSION_DAY}`}
        </p>
      </nav>

      <div className="flex min-w-0 flex-col gap-14">
        <h1 className="text-display">Labelling guide</h1>
        <Section section={GUIDE_SECTIONS.steps}>
          <Steps />
        </Section>
        <Section section={GUIDE_SECTIONS.rules}>
          <Rules />
        </Section>
        <Section section={GUIDE_SECTIONS.questions}>
          <Questions />
        </Section>
        <Section section={GUIDE_SECTIONS.changes}>
          <Changes />
        </Section>
        <Section section={GUIDE_SECTIONS.court} />
        <Section section={GUIDE_SECTIONS.shortcuts}>
          <Shortcuts />
        </Section>
      </div>
    </div>
  );
}
