"use client";

import { createContext, use, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Link as LinkIcon,
  Lock,
  Plus,
} from "lucide-react";
import { SettingsCard } from "@/components/dashboard/settings/settings-card";
import { SettingsButton } from "@/components/dashboard/settings/settings-button";
import { RolePill } from "@/components/ui/role-pill";
import { StatePill } from "@/components/ui/state-pill";
import { YouPill } from "@/components/ui/you-pill";
import { getInitials } from "@/lib/data/match-utils";
import {
  RoleMenu,
  assignableRoles,
} from "@/components/dashboard/settings/teams/role-menu";
import type {
  MemberRole,
  TeamInvite,
  TeamJoinLink,
  TeamMember,
} from "@/lib/data/team-settings-server";
import type { SeatUsage } from "@/lib/data/teams-server";
import { SeatBoxes } from "@/components/dashboard/team/dialog-shell";
import { setActiveWorkspaceThen } from "@/lib/workspace/actions";
import { trackWorkspaceSwitch } from "@/lib/analytics";
import type { RolePolicies } from "@/lib/workspace/role-note";
import { PROGRAM_ROLE_LABEL } from "@/lib/workspace/types";
import { cn } from "@/lib/utils";
import { PersonAvatar } from "@/components/ui/person-avatar";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import { useRememberMembersShape } from "@/components/dashboard/settings/teams/members-shape-memory";
import { StaffInviteDialog } from "@/components/dashboard/settings/teams/staff-invite-dialog";
import {
  formatInviteDate,
  JoinLinkPopover,
  type JoinLinkTriggerProps,
} from "@/components/dashboard/settings/teams/join-link-popover";
import { TEXT_LINK_CLASS } from "@/lib/ui/text-action";

const ROSTER_PATH = "/dashboard/team/roster";
const ROSTER_LINK_CLASS = `${TEXT_LINK_CLASS} inline-flex items-center gap-0.5 font-medium`;
const NOTE_CLASS =
  "border-t border-[var(--border-hairline)] pt-3 text-[11px] leading-[1.5] text-[var(--ink-600)]";
const ROW_CLASS =
  "flex min-h-[42px] items-center gap-2.5 border-t border-[var(--border-hairline)] py-1.5";

interface TeamMembersProps {
  programId: string;
  programName: string;
  isActiveWorkspace: boolean;
  members: readonly TeamMember[];
  invites: readonly TeamInvite[];
  /** The live join link — null when off, and always null for a player (RLS). */
  joinLink: TeamJoinLink | null;
  /** `programs.players_can_upload`, for the popover's note. */
  playersCanUpload: boolean;
  /** The program's saved policies: what the role menus say follows them. */
  policies: RolePolicies;
  seats: SeatUsage;
  /** Roster players with no login yet; they hold seats but have no row here. */
  unclaimedPlayers: number;
  viewerId: string;
  viewerRole: MemberRole;
  onMakeOwner: (member: TeamMember) => void;
  onError: (message: string | null) => void;
}

/**
 * Who is on the program: a Staff card and a Players card (2026-11-29, one
 * Members card before that). Each way in sits with the people it admits —
 * "Invite staff" emails staff, the join link admits players only — which is
 * what used to take a paragraph under one list to explain.
 *
 * Staff and coaches are invited from here; players are invited by email on the
 * Roster, whose dialog can bind an invitation to a player already listed so
 * their matches stay put. Removals are the Roster's too, and the Players note
 * is the way there. What someone IS is decided here, on their row: the role is
 * a menu on the rows the viewer may change, a pill with a lock for staff who
 * may not, and a plain pill for a player. Ownership starts from the same row
 * and commits in its own dialog.
 *
 * Seats are countable and few, so they are boxes rather than a bar, and they
 * sit on Players because a seat is a PLAYER on the roster, login or not. The
 * ones with no login have no row here, so the note counts them.
 */
export function TeamMembersCards(props: TeamMembersProps) {
  const people = [...props.members, ...props.invites];
  const players = people.filter((person) => person.role === "player").length;
  useRememberMembersShape(props.programId, {
    staff: people.length - players,
    players,
  });

  return (
    <>
      <StaffCard {...props} />
      <PlayersCard {...props} />
    </>
  );
}

function StaffCard(props: TeamMembersProps) {
  const { members, invites, viewerRole } = props;
  const [inviteOpen, setInviteOpen] = useState(false);
  const isStaff = viewerRole !== "player";

  return (
    <SettingsCard className="pb-2.5">
      <div className="flex min-h-8 items-center gap-2.5 pb-2.5">
        <CardHeading>Staff</CardHeading>
        {isStaff && (
          <SettingsButton
            variant="outline"
            size="sm"
            onClick={() => setInviteOpen(true)}
          >
            <Plus className="size-3" strokeWidth={1.75} aria-hidden="true" />
            Invite staff
          </SettingsButton>
        )}
      </div>

      {/* `program_roster` answers owner first, then coaches, then staff. */}
      <ul>
        {members
          .filter((member) => member.role !== "player")
          .map((member) => (
            <MemberRow key={member.userId} member={member} {...props} />
          ))}
        {invites
          .filter((invite) => invite.role !== "player")
          .map((invite) => (
            <InviteRow key={invite.id} invite={invite} showRole />
          ))}
      </ul>

      {/* Why the rows above carry locks. The owner has none. */}
      {viewerRole === "coach" && (
        <p className={cn(NOTE_CLASS, "pb-2")}>
          Only the owner can change a coach&rsquo;s role.
        </p>
      )}
      {viewerRole === "staff" && (
        <p className={cn(NOTE_CLASS, "pb-2")}>
          Only the owner and coaches can change roles.
        </p>
      )}

      {isStaff && (
        <StaffInviteDialog
          open={inviteOpen}
          onOpenChange={setInviteOpen}
          programId={props.programId}
          programName={props.programName}
          canInviteCoach={viewerRole === "owner"}
          policies={props.policies}
        />
      )}
    </SettingsCard>
  );
}

function PlayersCard(props: TeamMembersProps) {
  const {
    programId,
    isActiveWorkspace,
    members,
    invites,
    joinLink,
    seats,
    viewerRole,
  } = props;
  const { active } = useWorkspace();
  const isStaff = viewerRole !== "player";
  const players = members.filter((member) => member.role === "player");
  const invited = invites.filter((invite) => invite.role === "player");
  const goToRoster = setActiveWorkspaceThen.bind(null, programId, ROSTER_PATH);

  // Outside the active workspace the link has to switch workspaces first,
  // which only a server action can do.
  const rosterArrow = (
    <>
      Roster
      <ArrowUpRight className="size-3" strokeWidth={1.5} aria-hidden="true" />
    </>
  );
  const rosterLink = isActiveWorkspace ? (
    <Link href={ROSTER_PATH} className={ROSTER_LINK_CLASS}>
      {rosterArrow}
    </Link>
  ) : (
    <form
      action={goToRoster}
      onSubmit={() =>
        trackWorkspaceSwitch("team_settings", active, { kind: "team" })
      }
      className="inline"
    >
      <button type="submit" className={ROSTER_LINK_CLASS}>
        {rosterArrow}
      </button>
    </form>
  );

  return (
    <SettingsCard>
      {/* The controls drop under the title where the row is too narrow. */}
      <div className="flex min-h-8 flex-wrap items-center gap-2">
        <CardHeading>Players</CardHeading>
        {isStaff && (
          <div className="flex max-w-full items-center gap-2">
            <JoinLinkTriggerContext
              value={{ joinLink, locked: viewerRole === "staff" }}
            >
              <JoinLinkPopover
                trigger={JoinLinkTrigger}
                programId={programId}
                programName={props.programName}
                joinLink={joinLink}
                role={viewerRole}
                playersCanUpload={props.playersCanUpload}
                seats={seats}
                rosterLink={rosterLink}
              />
            </JoinLinkTriggerContext>
            {joinLink && <CopyJoinLink url={joinLink.url} />}
          </div>
        )}
      </div>

      <SeatPips seats={seats} />

      <ul>
        {players.map((member) => (
          <MemberRow key={member.userId} member={member} {...props} />
        ))}
        {invited.map((invite) => (
          <InviteRow key={invite.id} invite={invite} />
        ))}
      </ul>

      {/* A div, not a <p>: the Roster link can be a <form>. */}
      <div className={NOTE_CLASS}>
        {isStaff ? (
          <>
            {unclaimedSentence(props.unclaimedPlayers, players.length)}
            {rosterSentence({
              full:
                seats.seats > 0 && seats.used + seats.pending >= seats.seats,
              held: seats.pending > 0,
              // `used` too: a coach on the roster holds a seat, listed above.
              empty:
                players.length + invited.length + seats.used === 0 &&
                props.unclaimedPlayers === 0,
              linkOn: joinLink !== null,
              canTurnLinkOn: viewerRole !== "staff",
            })}{" "}
            {rosterLink}
          </>
        ) : (
          "Only the coaching staff can invite people or change roles."
        )}
      </div>
    </SettingsCard>
  );
}

/** Explains why more seats are taken than players are listed. */
function unclaimedSentence(unclaimed: number, listed: number): string {
  if (unclaimed === 0) return "";
  const who = listed > 0 ? `${unclaimed} more` : `${unclaimed}`;
  return `${who} on the roster ${unclaimed === 1 ? "hasn’t" : "haven’t"} signed up yet. `;
}

/** The note's last sentence, which the Roster link finishes. */
function rosterSentence({
  full,
  held,
  empty,
  linkOn,
  canTurnLinkOn,
}: {
  full: boolean;
  held: boolean;
  empty: boolean;
  linkOn: boolean;
  canTurnLinkOn: boolean;
}): string {
  if (full && !empty) {
    return held
      ? "To free a seat, remove a player or cancel an invite on the"
      : "To free a seat, remove a player on the";
  }
  if (!empty) return "Add or remove players on the";
  if (linkOn) return "No players yet. Share the join link, or add them on the";
  return canTurnLinkOn
    ? "No players yet. Turn on the join link, or add them on the"
    : "No players yet. Add them on the";
}

function CardHeading({ children }: { children: ReactNode }) {
  return (
    <span className="min-w-[96px] flex-1 text-[13px] font-medium text-[var(--ink-900)]">
      {children}
    </span>
  );
}

/** What is left leads; the 8px boxes on a 2px radius show the rest. */
function SeatPips({ seats }: { seats: SeatUsage }) {
  const total = Math.max(seats.seats, seats.used + seats.pending);
  const held = Math.min(seats.pending, Math.max(0, total - seats.used));
  const left = Math.max(0, total - seats.used - held);
  const full = left === 0;

  // A failed read answers zero seats; that is not a full team.
  if (seats.seats === 0) return <div className="pt-2.5" />;

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-2.5 pb-3.5">
      <span
        role="img"
        aria-label={`${seats.used} of ${total} seats taken by players, ${held} held by open invites`}
      >
        <SeatBoxes seats={seats} full={full} grouped />
      </span>
      <span
        className={cn(
          "text-[11px]",
          full ? "text-[var(--danger)]" : "text-[var(--ink-600)]",
        )}
      >
        {full ? `All ${total} seats taken` : `${left} of ${total} seats left`}
        {held > 0 &&
          ` · ${held} held by ${held === 1 ? "an invite" : "invites"}`}
      </span>
    </div>
  );
}

function MemberRow({
  member,
  programId,
  policies,
  viewerId,
  viewerRole,
  onMakeOwner,
  onError,
}: TeamMembersProps & { member: TeamMember }) {
  const { viewer } = useWorkspace();
  const isOwner = viewerRole === "owner";
  const isStaff = viewerRole !== "player";
  const isYou = member.userId === viewerId;
  const options = assignableRoles(viewerRole, viewerId, member);
  const canReceive =
    isOwner && !isYou && (member.role === "coach" || member.role === "staff");
  // Staff looking at a row that is not theirs to change — the owner's, a
  // coach's — see the lock; a player sees only the pill, because for them
  // nothing on the row was ever a control.
  const locked = isStaff && options.length === 0 && !isYou;

  return (
    <li className={cn("group", ROW_CLASS)}>
      <PersonAvatar
        initials={isYou ? viewer.initials : getInitials(member.name)}
        // The viewer's own from the workspace, so a photo changed a moment
        // ago in Profile shows here without a refetch.
        photoUrl={isYou ? viewer.avatarUrl : member.avatarUrl}
        className="size-[22px] shrink-0 text-[9px]"
      />
      <span className="min-w-0 truncate text-[12px] font-medium text-[var(--ink-900)]">
        {member.name}
      </span>
      {isYou && <YouPill className="shrink-0" />}
      {/* Whose login this is, for the people who decide what it may do: a
          display name alone can be one word. Not where the row is too narrow
          to say it, and not twice when the name already is the address. */}
      {isStaff && !isYou && member.email !== member.name && (
        <span className="hidden min-w-0 shrink-[2] truncate text-[11px] text-[var(--ink-600)] sm:block">
          {member.email}
        </span>
      )}
      <span className="flex-1" />
      {canReceive && (
        <button
          type="button"
          onClick={() => onMakeOwner(member)}
          className="shrink-0 cursor-pointer text-[11px] font-medium text-[var(--blue)] opacity-0 transition-opacity duration-[var(--duration-hover)] group-focus-within:opacity-100 group-hover:opacity-100 hover:text-[var(--blue-hover)] focus-visible:outline-none touch:opacity-100"
        >
          Make owner
        </button>
      )}
      <span className="flex min-w-[72px] shrink-0 items-center justify-end gap-1.5">
        {options.length > 0 ? (
          <RoleMenu
            programId={programId}
            userId={member.userId}
            role={member.role}
            options={options}
            policies={policies}
            uploadEnabled={member.uploadEnabled}
            note={
              isOwner
                ? "To hand over the team, use Make owner on a coach or staff member."
                : undefined
            }
            variant="text"
            onError={onError}
          />
        ) : (
          <>
            {locked && (
              <Lock
                className="size-[11px] text-[var(--ink-400)]"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            )}
            <RolePill role={member.role} />
          </>
        )}
      </span>
    </li>
  );
}

function InviteRow({
  invite,
  showRole = false,
}: {
  invite: TeamInvite;
  /** Staff invitations can be a coach's; a player's card says the rest. */
  showRole?: boolean;
}) {
  return (
    <li className={ROW_CLASS}>
      <span
        aria-hidden="true"
        className="size-[22px] shrink-0 rounded-full border border-dashed border-[var(--ink-300)]"
      />
      <span className="min-w-0 truncate text-[12px] text-[var(--ink-600)]">
        {invite.email}
      </span>
      <span className="flex-1" />
      <span className="shrink-0 text-[11px] text-[var(--ink-600)]">
        {showRole && `${PROGRAM_ROLE_LABEL[invite.role]} · `}
        Sent {formatInviteDate(invite.createdAt)}
      </span>
      <StatePill outline className="shrink-0">
        Invited
      </StatePill>
    </li>
  );
}

const COPY_LABEL = {
  idle: "Copy join link",
  copied: "Copied",
  failed: "Couldn’t copy",
};

function CopyJoinLink({ url }: { url: string }) {
  const [state, setState] = useState<keyof typeof COPY_LABEL>("idle");

  async function copy() {
    let next: keyof typeof COPY_LABEL = "copied";
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // The popover beside this still shows the link to select by hand.
      next = "failed";
    }
    setState(next);
    window.setTimeout(() => setState("idle"), 2000);
  }

  const Icon = state === "copied" ? Check : Copy;
  return (
    <SettingsButton
      variant="outline"
      size="sm"
      aria-live="polite"
      // Fixed, so the label swapping does not move the words beside it.
      className="w-[118px] px-0"
      onClick={copy}
    >
      <Icon className="size-3" strokeWidth={1.75} aria-hidden="true" />
      {COPY_LABEL[state]}
    </SettingsButton>
  );
}

/**
 * What `JoinLinkTrigger` draws. On context because `JoinLinkPopover` takes a
 * component, not an element (see its `trigger` note), and the component has to
 * stay the same one: a trigger swapped per state would remount its button
 * under the open popover the moment the link is turned on.
 */
const JoinLinkTriggerContext = createContext<{
  joinLink: TeamJoinLink | null;
  /** Staff: may read that the link is off, not turn it on. */
  locked: boolean;
}>({ joinLink: null, locked: true });

/**
 * The popover's trigger: who the live link admits, so an open link is visible
 * without opening anything. Off, it is the button that turns it on — except
 * for staff, who may not, and only read that it is off.
 *
 * Radix hands it `onClick`, the popover ARIA and a `ref` (a plain prop in
 * React 19), and all of them land on the one `<button>`.
 */
function JoinLinkTrigger(props: JoinLinkTriggerProps) {
  const { joinLink, locked } = use(JoinLinkTriggerContext);
  const isButton = joinLink === null && !locked;

  return (
    <SettingsButton
      variant="outline"
      size="sm"
      {...props}
      className={
        isButton
          ? undefined
          : "-ml-2 gap-1 border-transparent bg-transparent px-2 font-normal text-[var(--ink-600)] last:-mr-2 hover:text-[var(--ink-900)] data-[state=open]:bg-[var(--surface-subtle)]"
      }
    >
      {isButton ? (
        <>
          <LinkIcon className="size-3" strokeWidth={1.75} aria-hidden="true" />
          Turn on join link
        </>
      ) : (
        <>
          {joinLink === null
            ? "Join link off"
            : joinLink.mode === "approve"
              ? "Approval needed"
              : "Anyone can join"}
          <ChevronDown
            className="size-3"
            strokeWidth={1.5}
            aria-hidden="true"
          />
        </>
      )}
    </SettingsButton>
  );
}
