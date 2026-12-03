"use client";

import { useState } from "react";
import {
  AutoTodoSettings,
  type AutoTodoExclusion,
} from "@/components/admin/labels/auto-todo-settings";

/**
 * `/design/labels-auto`: the proposed Automatic To do, on fixtures. The
 * settings card is live in this page only; the emails are the real templates
 * rendered with made-up inputs.
 */

interface PreviewEmail {
  subject: string;
  from?: string;
  html: string;
}

const WORKSPACES: AutoTodoExclusion[] = [
  { key: "program:1", name: "Northfield University Men's", kind: "team" },
  { key: "program:2", name: "Westbrook College Women's", kind: "team" },
  { key: "program:3", name: "ZZ Test Program", kind: "team" },
  { key: "user:1", name: "Jordan Chen", kind: "personal" },
  { key: "user:2", name: "Priya Shah", kind: "personal" },
];

export function LabelsAutoPreview({
  emails,
}: {
  emails: {
    labeller: PreviewEmail;
    ready: PreviewEmail;
    verified: PreviewEmail;
  };
}) {
  const [enabled, setEnabled] = useState(true);
  const [excluded, setExcluded] = useState<string[]>(["program:3"]);

  const exclusions = WORKSPACES.filter((w) => excluded.includes(w.key));
  const candidates = WORKSPACES.filter((w) => !excluded.includes(w.key));

  return (
    <main className="mx-auto flex max-w-[1080px] flex-col gap-16 px-14 pt-10 pb-24">
      <header className="flex flex-col gap-2">
        <h1 className="text-display">Automatic To do</h1>
        <p className="max-w-[72ch] text-[13px] leading-[1.6] text-[var(--ink-600)]">
          With Automatic To do on, every analysed match goes into the labellers’
          To do by itself, each labeller gets an email, and the player’s emails
          say a check is coming. Nothing here reads or writes.
        </p>
      </header>

      <Section
        id="admin"
        title="1. Admin › Labels"
        note="A new block above Not in To do. The switch and the list work on this page."
      >
        <div className="rounded-[var(--radius-card)] bg-[var(--surface-page)] p-8">
          <AutoTodoSettings
            enabled={enabled}
            onEnabledChange={setEnabled}
            exclusions={exclusions}
            candidates={candidates}
            onExclude={(key) => setExcluded((k) => [...k, key])}
            onInclude={(key) => setExcluded((k) => k.filter((x) => x !== key))}
          />
        </div>
      </Section>

      <Section
        id="labeller"
        title="2. Email to each labeller"
        note="New. One per match, sent when its results land and it enters To do. Signed by Cj and sent under Cj's name; replies go to the team inbox."
      >
        <EmailCard email={emails.labeller} />
      </Section>

      <Section
        id="player"
        title="3. Emails to the player"
        note="Already built. With the match in To do before this email goes out, it says a check is coming. The second email goes out once the labels are published."
      >
        <div className="grid gap-8 lg:grid-cols-2">
          <EmailCard email={emails.ready} />
          <EmailCard email={emails.verified} />
        </div>
      </Section>
    </main>
  );
}

function Section({
  id,
  title,
  note,
  children,
}: {
  id: string;
  title: string;
  note: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h2 id={id} className="text-title-lg">
          {title}
        </h2>
        <p className="max-w-[72ch] text-[13px] text-[var(--ink-600)]">{note}</p>
      </div>
      {children}
    </section>
  );
}

function EmailCard({ email }: { email: PreviewEmail }) {
  const [height, setHeight] = useState(900);
  return (
    <div className="overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] shadow-[var(--shadow-card)]">
      <dl className="m-0 grid grid-cols-[64px_1fr] gap-x-3 gap-y-1 border-b border-[var(--border-hairline)] px-4 py-3 text-[12px]">
        <dt className="text-[var(--ink-600)]">From</dt>
        <dd className="m-0 text-[var(--ink-900)]">
          {email.from ?? "Advantage <team@advantage-analytics.com>"}
        </dd>
        <dt className="text-[var(--ink-600)]">Subject</dt>
        <dd className="m-0 font-medium text-[var(--ink-900)]">
          {email.subject}
        </dd>
      </dl>
      <iframe
        aria-label={email.subject}
        srcDoc={email.html}
        scrolling="no"
        onLoad={(event) => {
          const doc = event.currentTarget.contentDocument;
          if (doc) setHeight(doc.documentElement.scrollHeight);
        }}
        style={{ height }}
        className="block w-full border-0"
      />
    </div>
  );
}
