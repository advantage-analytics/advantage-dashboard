import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { createLoader } from "./fixtures/vm-modules";

/**
 * Settings › Teams' Staff and Players cards, per viewer. Offline static
 * markup: what is asserted is who is shown which control, and what the seats
 * line and its note say at the edges.
 */
type Role = "owner" | "coach" | "staff" | "player";

const loader = createLoader({
  stubs: {
    "next/link": {
      __esModule: true,
      default: (props: { href: string; children: React.ReactNode }) =>
        React.createElement("a", { href: props.href }, props.children),
    },
    "next/navigation": { useRouter: () => ({ refresh() {} }) },
    "@/lib/workspace/actions": { setActiveWorkspaceThen: () => {} },
    "@/components/dashboard/workspace-provider": {
      useWorkspace: () => ({ viewer: { initials: "VV", avatarUrl: null } }),
    },
    "@/components/dashboard/settings/team-actions": {},
    "@/components/dashboard/settings/teams/staff-invite-dialog": {
      StaffInviteDialog: () => null,
    },
    "@/components/dashboard/settings/teams/role-menu": {
      RoleMenu: () => React.createElement("i", null, "[menu]"),
      assignableRoles: (
        viewer: Role,
        viewerId: string,
        member: { userId: string; role: Role },
      ) =>
        member.userId === viewerId || member.role === "owner"
          ? []
          : viewer === "owner"
            ? ["coach", "staff", "player"]
            : [],
    },
    "@/components/dashboard/settings/teams/join-link-popover": {
      formatInviteDate: () => "Nov 19",
      JoinLinkPopover: ({ trigger }: { trigger: React.ComponentType }) =>
        React.createElement(trigger),
    },
    "@/components/dashboard/team/dialog-shell": { SeatBoxes: () => null },
  },
});

const { TeamMembersCards } = loader.load(
  "src/components/dashboard/settings/teams/team-members-card.tsx",
) as { TeamMembersCards: React.ComponentType<Record<string, unknown>> };

const person = (userId: string, role: Role) => ({
  userId,
  name: `Name ${userId}`,
  email: `${userId}@example.edu`,
  role,
  avatarUrl: null,
  uploadEnabled: true,
});

const MEMBERS = [
  person("owner", "owner"),
  person("coach", "coach"),
  person("staff", "staff"),
  person("player", "player"),
];

const LINK = {
  url: "https://app.example.com/join/abc",
  mode: "open",
  createdAt: "2026-10-11T00:00:00Z",
  createdByName: null,
  createdByMe: true,
  uses: 0,
};

function render(viewerRole: Role, over: Record<string, unknown> = {}): string {
  return renderToStaticMarkup(
    React.createElement(TeamMembersCards, {
      programId: "p",
      programName: "Test University",
      isActiveWorkspace: true,
      members: MEMBERS,
      invites: [],
      joinLink: viewerRole === "player" ? null : LINK,
      playersCanUpload: true,
      policies: { uploadPolicy: "everyone", eventsPolicy: "staff" },
      seats: { seats: 25, used: 1, pending: 0 },
      unclaimedPlayers: 0,
      viewerId: viewerRole,
      viewerRole,
      onMakeOwner: () => {},
      onError: () => {},
      ...over,
    }),
  )
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
}

test("a player sees names and roles, and no control or address", () => {
  const text = render("player");
  expect(text).not.toMatch(/Invite staff|Copy join link|Make owner|@example/);
  expect(text).not.toContain("[menu]");
  expect(text).toContain("Only the coaching staff can invite people");
});

test("the owner gets the menus and Make owner on staff only", () => {
  const text = render("owner");
  expect(text.match(/Make owner/g)).toHaveLength(2);
  expect(text.match(/\[menu\]/g)).toHaveLength(3);
  expect(text).toContain("player@example.edu");
  expect(text).not.toContain("owner@example.edu");
});

test("coach and staff read why a row is locked", () => {
  expect(render("coach")).toContain("Only the owner can change a coach");
  expect(render("staff")).toContain("Only the owner and coaches can change");
  expect(render("coach")).not.toContain("Make owner");
});

test("the join link says its state, and only its changers may turn it on", () => {
  expect(render("owner")).toContain("Anyone can join");
  expect(render("owner", { joinLink: { ...LINK, mode: "approve" } })).toContain(
    "Approval needed",
  );
  expect(render("coach", { joinLink: null })).toContain("Turn on join link");
  expect(render("staff", { joinLink: null })).toContain("Join link off");
  expect(render("owner", { joinLink: null })).not.toContain("Copy join link");
});

test("roster players with no login are counted in the note", () => {
  expect(
    render("owner", {
      unclaimedPlayers: 2,
      seats: { seats: 25, used: 3, pending: 0 },
    }),
  ).toContain("2 more on the roster haven’t signed up yet.");
});

test("full, held and failed seat reads each say what is true", () => {
  const full = render("owner", { seats: { seats: 2, used: 2, pending: 0 } });
  expect(full).toContain("All 2 seats taken");
  expect(full).toContain("To free a seat, remove a player on the");

  const held = render("owner", { seats: { seats: 2, used: 1, pending: 1 } });
  expect(held).toContain("held by an invite");
  expect(held).toContain("remove a player or cancel an invite on the");

  // `getProgramSeatUsage` answers zeros when the read fails.
  const failed = render("owner", { seats: { seats: 0, used: 0, pending: 0 } });
  expect(failed).not.toMatch(/seats taken|seats left|free a seat/);
});

test("a team with nobody on it names the next step", () => {
  const none = {
    members: [person("owner", "owner")],
    seats: { seats: 25, used: 0, pending: 0 },
  };
  expect(render("owner", none)).toContain(
    "No players yet. Share the join link",
  );
  expect(render("owner", { ...none, joinLink: null })).toContain(
    "No players yet. Turn on the join link",
  );
  // A coach on the roster holds a seat without being listed as a player.
  expect(
    render("owner", { ...none, seats: { seats: 25, used: 1, pending: 0 } }),
  ).not.toContain("No players yet");
});
