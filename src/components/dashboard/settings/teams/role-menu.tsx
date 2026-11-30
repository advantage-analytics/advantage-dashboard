"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { MenuSelect, type MenuOption } from "@/components/ui/menu-select";
import { setProgramMemberRole } from "@/components/dashboard/settings/team-actions";
import { actionRejected } from "@/lib/ui/action-rejected";
import type { MemberRole } from "@/lib/data/team-settings-server";
import { roleNote, type RolePolicies } from "@/lib/workspace/role-note";
import { PROGRAM_ROLE_LABEL } from "@/lib/workspace/types";

export type AssignableRole = Exclude<MemberRole, "owner">;

const ROLES: readonly AssignableRole[] = ["coach", "staff", "player"];

/** Where ownership moves instead — for the one viewer who can move it. */
const OWNER_NOTE =
  "To hand over the team, use Make owner on a coach or staff member.";

/**
 * The role, as a menu, on a member row the viewer may change.
 *
 * `MenuSelect`, narrowed to the row: options come from the caller (an owner
 * sees three, a coach two) and owner is never among them, so the menu tells
 * whoever can move ownership where it moves instead. Each option says what the
 * role can do under the program's saved policies (`roleNote`). Picking commits
 * at once; the row behind it re-renders from the server.
 *
 * `action` exists so the admin console can reuse this row without a second
 * copy of it. It defaults to the Settings action, so every existing caller —
 * and every existing test — is untouched; the admin surface passes
 * `adminSetProgramMemberRole`, which takes the same input and returns the same
 * shape but is gated on `requireAdmin()` rather than membership. The component
 * stays ignorant of which one it got: both refuse in the database, and both
 * hand back a sentence this row can show.
 */
export function RoleMenu({
  programId,
  userId,
  role,
  options,
  policies,
  uploadEnabled,
  canTransfer,
  variant = "pill",
  onError,
  action = setProgramMemberRole,
}: {
  programId: string;
  userId: string;
  role: MemberRole;
  options: readonly AssignableRole[];
  /** The program's saved policies, which decide what each role can do. */
  policies: RolePolicies;
  /** The member's own "Can send video" switch, for the Player line. */
  uploadEnabled: boolean;
  /** The viewer can move ownership, so the menu says where. */
  canTransfer: boolean;
  /** A word in the Staff and Players rows; the admin list keeps the box. */
  variant?: "text" | "pill";
  onError: (message: string | null) => void;
  action?: typeof setProgramMemberRole;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const menuOptions = ROLES.filter((option) => options.includes(option)).map(
    (option): MenuOption<AssignableRole> => ({
      value: option,
      label: PROGRAM_ROLE_LABEL[option],
      description: roleNote(option, policies, uploadEnabled),
    }),
  );

  return (
    <MenuSelect
      label={`Change role, currently ${PROGRAM_ROLE_LABEL[role]}`}
      // The owner's role is never assignable, so it is never `value` here —
      // rows that hold it draw as a pill, not this menu.
      value={role as AssignableRole}
      options={menuOptions}
      variant={variant}
      align="end"
      className={variant === "pill" ? "h-7 w-[92px] px-2.5" : undefined}
      width={288}
      note={canTransfer ? OWNER_NOTE : undefined}
      disabled={isPending}
      onChange={(next) => {
        onError(null);
        startTransition(async () => {
          const result = await action({
            programId,
            userId,
            role: next,
          }).catch(actionRejected);
          if (!result.ok) {
            onError(result.error);
            return;
          }
          router.refresh();
        });
      }}
    />
  );
}

/**
 * Which roles the viewer may set on one row. Empty means the row is not
 * theirs to change and draws as a pill. Mirrors `set_program_member_role`,
 * which is the rule; this is what stops a menu opening on a refusal.
 */
export function assignableRoles(
  viewerRole: MemberRole,
  viewerId: string,
  member: { userId: string; role: MemberRole },
): readonly AssignableRole[] {
  if (member.userId === viewerId || member.role === "owner") return [];
  if (viewerRole === "owner") return ["coach", "staff", "player"];
  if (
    viewerRole === "coach" &&
    (member.role === "staff" || member.role === "player")
  ) {
    return ["staff", "player"];
  }
  return [];
}
