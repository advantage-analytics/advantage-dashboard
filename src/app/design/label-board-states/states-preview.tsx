"use client";

import type { ReactNode } from "react";
import { AdminPage } from "@/components/admin/admin-page";
import {
  LabelsBoard,
  LabelsHeading,
} from "@/components/admin/labels/labels-board";
import {
  AdminLaneRow,
  type AdminLane,
} from "@/components/admin/labels-board/label-job-row";
import { AssignedSessionsList } from "@/components/label/assigned-sessions-list";
import { LabelBoard } from "@/components/label/label-board";
import { LabelHeader } from "@/components/label/label-header";
import { advButton } from "@/lib/ui/adv-button";
import { ConsoleScene, Into, RAIL_HEADER, RailStrip } from "./console-scene";
import {
  ADMIN_BOARD,
  EMPTY_ADMIN,
  EMPTY_LABELLER,
  MINE,
  NOW,
  PEOPLE,
  ROWS,
  at,
  labellerBoard,
  type StateRow,
} from "./fixture";
import {
  AdminCard,
  ProposedAdminEmpty,
  ProposedAdminLanes,
  ProposedAdminList,
} from "./proposed-admin";
import {
  ProposedOverview,
  ProposedOverviewFilm,
  type OverviewState,
} from "./proposed-overview";
import {
  LabellerOverviewCard,
  LabellerOverviewDrawer,
  OverviewCard,
  OverviewDrawer,
  OverviewInFullScreen,
  OverviewOneScreen,
  OverviewScoreboard,
  OverviewUploadPanel,
} from "./proposed-overview-lean";
import { OverviewPlace } from "./proposed-overview-three";
import {
  DialogDirection,
  ListDetails,
  ListWithDetails,
} from "./proposed-dialogs";
import {
  MineCard,
  MinePublished,
  ProposedLabeller,
  ProposedLabellerEmpty,
  ProposedLabellerLoading,
  ProposedLabellerYoursFirst,
  ProposedPractice,
} from "./proposed-labeller";

/** One frame of `/label`: its header, then the page column. */
function LabelFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-[var(--surface-card)]">
      <LabelHeader />
      <AdminPage className="gap-10">{children}</AdminPage>
    </div>
  );
}

/** One card on a lane's grey ground, for the state sheet's pictures. */
function Shot({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div
      data-shot={name}
      className="w-[379px] rounded-[var(--radius-card)] bg-[var(--surface-subtle)] p-2"
    >
      {children}
    </div>
  );
}

const todayLane = (row: StateRow): AdminLane =>
  row.publishedAt ? "toCheck" : row.labellerId ? "inProgress" : "todo";

const TodayAdmin = ({ row }: { row: StateRow }) => (
  <AdminLaneRow row={row} lane={todayLane(row)} now={NOW} labellers={PEOPLE} />
);

/** Every card, today and proposed, each under its own name for the camera. */
function Cards() {
  return (
    <main className="flex flex-wrap items-start gap-6 p-6">
      {Object.entries(ROWS).map(([key, row]) => (
        <div key={key} className="flex flex-col gap-3">
          <Shot name={`admin-${key}-today`}>
            <TodayAdmin row={row} />
          </Shot>
          <Shot name={`admin-${key}-next`}>
            <AdminCard row={row} />
          </Shot>
        </div>
      ))}
      <Shot name="admin-hover-next">
        <AdminCard row={ROWS.notStarted} hovered />
      </Shot>
      <Shot name="admin-opening-next">
        <AdminCard row={ROWS.notStarted} opening />
      </Shot>
      <Shot name="admin-checked-next">
        <AdminCard row={ROWS.late} justChecked />
      </Shot>
      {(["notOpened", "working", "ready", "sentBack"] as const).map((key) => (
        <Shot key={key} name={`mine-${key}-next`}>
          <MineCard row={MINE[key]} />
        </Shot>
      ))}
      <Shot name="mine-published-next">
        <MinePublished row={MINE.published} />
      </Shot>
      <Shot name="mine-checked-next">
        <MinePublished row={MINE.checked} />
      </Shot>
    </main>
  );
}

const TodayPractice = () => (
  <section className="flex flex-col gap-3">
    <h2 className="text-[13px] font-semibold text-[var(--ink-900)]">
      Practice sets
    </h2>
    <AssignedSessionsList
      sessions={[0, 34, 92].map((checked, i) => ({
        id: `practice-${i}`,
        status: i === 2 ? "submitted" : "labelling",
        assignedAt: at(-24 * (i + 1)),
        submittedAt: null,
        checked,
        total: 92,
        openCounts: null,
        practice: true,
      }))}
    />
  </section>
);

const today = (held: (typeof MINE)[keyof typeof MINE] | null) => (
  <LabelFrame>
    <LabelBoard board={labellerBoard(held)} now={NOW} canClaim />
  </LabelFrame>
);

const adminLede =
  "2 published matches to check. 1 match is overdue for labelling. 1 is back with its labeller for fixes.";

const rail = (strip: ReactNode) => (
  <Into selector={RAIL_HEADER} where="after">
    {strip}
  </Into>
);

const overview = (
  state: OverviewState,
  viewer: "admin" | "labeller" = "admin",
) => (
  <AdminPage>
    <ConsoleScene state={state} viewer={viewer} layout="overview" />
  </AdminPage>
);

const SCENES: Record<string, () => ReactNode> = {
  cards: () => <Cards />,

  "admin-today": () => (
    <AdminPage className="gap-8">
      <LabelsHeading
        lede={<p className="text-body-sm mt-[9px]">{adminLede}</p>}
      />
      <LabelsBoard board={ADMIN_BOARD} now={NOW} labellers={PEOPLE} />
    </AdminPage>
  ),
  "admin-a": () => (
    <AdminPage className="gap-8">
      <ProposedAdminLanes />
    </AdminPage>
  ),
  "admin-assign": () => (
    <AdminPage className="gap-8">
      <ProposedAdminLanes assigning={ROWS.notStarted.jobId} />
    </AdminPage>
  ),
  "admin-reassign": () => (
    <AdminPage className="gap-8">
      <ProposedAdminLanes assigning={ROWS.quiet.jobId} />
    </AdminPage>
  ),
  "admin-b": () => (
    <AdminPage className="gap-8">
      <ProposedAdminList />
    </AdminPage>
  ),
  "admin-empty-today": () => (
    <AdminPage className="gap-8">
      <LabelsHeading
        lede={
          <p className="text-body-sm mt-[9px]">
            No published matches to check.
          </p>
        }
      />
      <LabelsBoard board={EMPTY_ADMIN} now={NOW} />
    </AdminPage>
  ),
  "admin-empty-next": () => (
    <AdminPage className="gap-8">
      <ProposedAdminEmpty />
    </AdminPage>
  ),

  "label-free-today": () => today(null),
  "label-free-next": () => (
    <LabelFrame>
      <ProposedLabeller held={null} />
    </LabelFrame>
  ),
  "label-holding-today": () => today(MINE.working),
  "label-holding-a": () => (
    <LabelFrame>
      <ProposedLabeller held={MINE.working} />
    </LabelFrame>
  ),
  "label-holding-b": () => (
    <LabelFrame>
      <ProposedLabellerYoursFirst held={MINE.working} />
    </LabelFrame>
  ),
  "label-ready-today": () => today(MINE.ready),
  "label-sent-today": () => today(MINE.sentBack),
  "label-opened-today": () => today(MINE.notOpened),
  "label-published-next": () => (
    <LabelFrame>
      <ProposedLabeller held={null} justPublished />
    </LabelFrame>
  ),
  "label-refused-next": () => (
    <LabelFrame>
      <ProposedLabeller held={null} refusal />
    </LabelFrame>
  ),
  "label-empty-today": () => (
    <LabelFrame>
      <LabelBoard board={EMPTY_LABELLER} now={NOW} canClaim />
    </LabelFrame>
  ),
  "label-empty-next": () => (
    <LabelFrame>
      <ProposedLabellerEmpty />
    </LabelFrame>
  ),
  "label-loading-next": () => (
    <LabelFrame>
      <ProposedLabellerLoading />
    </LabelFrame>
  ),
  "practice-today": () => (
    <LabelFrame>
      <TodayPractice />
    </LabelFrame>
  ),
  "practice-next": () => (
    <LabelFrame>
      <ProposedPractice />
    </LabelFrame>
  ),

  "match-working-today": () => (
    <ConsoleScene state="working" viewer="labeller" layout="black" />
  ),
  "match-ready-today": () => (
    <ConsoleScene state="ready" viewer="labeller" layout="black" />
  ),
  "match-ready-a": () => (
    <>
      <ConsoleScene state="ready" viewer="labeller" layout="black" />
      {rail(
        <RailStrip
          title="Nothing left to fix"
          detail="All 98 points are checked."
          primary="Publish"
        />,
      )}
    </>
  ),
  "match-ready-b": () => (
    <>
      <ConsoleScene state="ready" viewer="labeller" layout="black" />
      <Into selector={RAIL_HEADER} where="inside">
        <button type="button" className={advButton("primary", "sm")}>
          Publish
        </button>
      </Into>
    </>
  ),
  "match-sent-next": () => (
    <>
      <ConsoleScene state="working" viewer="labeller" layout="black" />
      {rail(
        <RailStrip
          title="Sent back 2 h ago"
          detail="Set 2, game 5 has two points merged into one."
          quiet="Hide"
        />,
      )}
    </>
  ),
  "match-failed-next": () => (
    <>
      {/* The strip says it whole, so the header's cut-off line goes. */}
      <style>{`[data-save-status="error"]{display:none}`}</style>
      <ConsoleScene state="working" viewer="labeller" layout="black" />
      {rail(
        <RailStrip
          title="Your last change was not saved"
          detail="Could not reach the server. The point is back as it was."
          primary="Try again"
        />,
      )}
    </>
  ),
  "match-novideo-today": () => (
    <ConsoleScene state="noVideo" viewer="labeller" layout="black" />
  ),
  "match-novideo-next": () => (
    <>
      <ConsoleScene state="noVideo" viewer="labeller" layout="black" />
      {rail(
        <RailStrip
          title="This match has no video"
          detail="It can’t be labelled without one. Tell an admin."
          quiet="Back to my matches"
        />,
      )}
    </>
  ),
  "match-published-today": () => (
    <ConsoleScene state="published" viewer="admin" layout="black" />
  ),
  "match-published-next": () => (
    <>
      <ConsoleScene state="published" viewer="admin" layout="black" />
      {rail(
        <RailStrip
          title="Published"
          detail="These are the player’s points now. Reopen to change them."
          quiet="Reopen"
        />,
      )}
    </>
  ),
  "overview-working-today": () => overview("working"),
  "overview-working-a": () => <ProposedOverview state="working" />,
  "overview-working-b": () => <ProposedOverviewFilm state="working" />,
  "overview-working-c": () => <OverviewOneScreen />,
  "overview-working-d": () => <OverviewScoreboard />,
  "overview-working-e": () => <OverviewDrawer state="working" />,
  "overview-published-e": () => <OverviewDrawer state="published" />,
  ...Object.fromEntries(
    (["working", "ready", "sentBack", "published"] as const).map((state) => [
      `overview-labeller-${state}-e`,
      () => (
        <LabelFrame>
          <LabellerOverviewDrawer state={state} />
        </LabelFrame>
      ),
    ]),
  ),
  ...Object.fromEntries(
    (["page", "dialog", "drawer"] as const).flatMap((place) =>
      (
        [
          "working",
          "long",
          "edit",
          "menu",
          "published",
          "labeller",
          "labeller-edit",
          "labeller-ready",
          "labeller-sent",
        ] as const
      ).map((kind) => [
        `overview-${place}-${kind}`,
        () => (
          <OverviewPlace
            place={place}
            kind={kind}
            frame={(children) =>
              kind.startsWith("labeller") ? (
                <LabelFrame>{children}</LabelFrame>
              ) : (
                <AdminPage className="gap-8">{children}</AdminPage>
              )
            }
          />
        ),
      ]),
    ),
  ),
  ...Object.fromEntries(
    (["score", "video", "list", "beside", "steps"] as const).flatMap((look) =>
      (
        [
          "working",
          "long",
          "published",
          "labeller",
          "labeller-ready",
          "labeller-sent",
        ] as const
      ).map((kind) => [
        `dialog-${look}-${kind}`,
        () => (
          <DialogDirection
            look={look}
            kind={kind}
            frame={(children) =>
              kind.startsWith("labeller") ? (
                <LabelFrame>{children}</LabelFrame>
              ) : (
                <AdminPage className="gap-8">{children}</AdminPage>
              )
            }
          />
        ),
      ]),
    ),
  ),
  ...Object.fromEntries(
    (
      ["edit", "menu", "players", "published-edit", "labeller-edit"] as const
    ).map((kind) => [
      `dialog-list-${kind}`,
      () => (
        <ListDetails
          kind={kind}
          frame={(children) =>
            kind === "labeller-edit" ? (
              <LabelFrame>{children}</LabelFrame>
            ) : (
              <AdminPage className="gap-8">{children}</AdminPage>
            )
          }
        />
      ),
    ]),
  ),
  ...Object.fromEntries(
    (
      [
        "working",
        "long",
        "edit",
        "menu",
        "published",
        "published-edit",
        "labeller",
        "labeller-edit",
        "labeller-ready",
        "labeller-sent",
      ] as const
    ).map((kind) => [
      `dialog-tabs-${kind}`,
      () => (
        <ListWithDetails
          kind={kind}
          frame={(children) =>
            kind.startsWith("labeller") ? (
              <LabelFrame>{children}</LabelFrame>
            ) : (
              <AdminPage className="gap-8">{children}</AdminPage>
            )
          }
        />
      ),
    ]),
  ),
  "overview-working-g-e": () => <OverviewCard state="working" where="inside" />,
  "overview-published-g-e": () => (
    <OverviewCard state="published" where="inside" />
  ),
  "overview-working-h-e": () => <OverviewCard state="working" where="beside" />,
  ...Object.fromEntries(
    (["working", "ready", "sentBack"] as const).map((state) => [
      `overview-labeller-${state}-g-e`,
      () => (
        <LabelFrame>
          <LabellerOverviewCard state={state} />
        </LabelFrame>
      ),
    ]),
  ),
  "overview-upload-e": () => <OverviewUploadPanel viewer="admin" />,
  "overview-labeller-upload-e": () => (
    <LabelFrame>
      <OverviewUploadPanel viewer="labeller" />
    </LabelFrame>
  ),
  "overview-working-f": () => <OverviewInFullScreen />,
  "overview-ready-today": () => overview("ready"),
  "overview-ready-a": () => <ProposedOverview state="ready" />,
  "overview-published-today": () => overview("published"),
  "overview-published-a": () => <ProposedOverview state="published" />,
  "overview-labeller-today": () => overview("working", "labeller"),
  "overview-labeller-a": () => (
    <ProposedOverview state="working" viewer="labeller" />
  ),
};

export function LabelBoardStates({ scene }: { scene: string }) {
  const draw = SCENES[scene];
  // Both layouts, /admin and /label, are white; the bare page behind is not.
  if (draw)
    return <div className="min-h-dvh bg-[var(--surface-card)]">{draw()}</div>;
  return (
    <main className="flex flex-col gap-2 p-14">
      <h1 className="text-display">Label board and match states</h1>
      {Object.keys(SCENES).map((name) => (
        <a
          key={name}
          href={`/design/label-board-states?scene=${name}`}
          className="text-[13px] font-medium text-[var(--blue)]"
        >
          {name}
        </a>
      ))}
    </main>
  );
}
