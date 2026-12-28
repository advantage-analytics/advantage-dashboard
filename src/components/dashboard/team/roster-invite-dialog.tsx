"use client";

import { useState, useTransition } from "react";
import {
  AlertCircle,
  Link as LinkIcon,
  Link2,
  Loader2,
  Mail,
  Users,
  X,
} from "lucide-react";
import {
  SettingsField,
  SettingsUnderlineInput,
} from "@/components/dashboard/settings/settings-card";
import { AdvSwitch } from "@/components/ui/adv-switch";
import { advButton } from "@/lib/ui/adv-button";
import { roleNote } from "@/lib/workspace/role-note";
import { RolePill } from "@/components/ui/role-pill";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import {
  inviteMember,
  setPlayersCanUpload,
} from "@/components/dashboard/settings/team-actions";
import {
  DialogInfoRow,
  SeatNote,
  DialogProblem,
  LOOKS_LIKE_EMAIL,
  MethodPills,
  RoleCard,
  RoleChoice,
  RosterDialog,
} from "@/components/dashboard/team/dialog-shell";
import {
  InviteTargetPicker,
  type ManagedPlayer,
} from "@/components/dashboard/team/invite-target-picker";
import {
  inviteRequests,
  inviteTarget,
  uniqueAddresses,
} from "@/components/dashboard/team/roster-invite-plan";
import { JoinLinkPanel } from "@/components/dashboard/settings/teams/join-link-popover";
import type { SeatUsage } from "@/lib/data/team-roster-server";
import type { TeamJoinLink } from "@/lib/data/team-settings-server";
import {
  OwnAddressNotice,
  isOwnAddress,
  type OwnAddressOffer,
} from "./add-self-dialog";
import { TEXT_ACTION_CLASS } from "@/lib/ui/text-action";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";

/**
 * Designs 6b, 7a and 7b — one dialog, not three.
 *
 * They are frames of the same object, and every difference between them is
 * DERIVED from two pieces of state rather than stored:
 *
 *   6b  no target chosen, picker closed   — email + role, the plain invitation
 *   7a  picker open                       — "who is this for"
 *   7b  a profile chosen                  — email prefilled, role fixed, the
 *                                           note about what stays put
 *   7c  a typed address matches a profile — the tripwire, proposing the link
 *
 * 9b is the same object again, and settles the two lines above the fields: the
 * title names the program this invitation is into, and one description covers
 * every frame rather than one per branch.
 *
 * There is deliberately no `mode` enum and no frame counter. Adding one is how
 * the four drift apart: the picker and the tripwire would each get their own
 * idea of whether an invitation is "linked", and one of them would be wrong.
 * It is also what keeps "Link to P. Sharma" from being a second code path — it
 * fires exactly the same `pick()` the picker does.
 *
 * ── The tripwire costs no round trip ────────────────────────────────────────
 * The picker already has every coach-managed player and their address loaded,
 * so matching a typed address is a lookup over an array that is already here.
 * The authority is still `create_program_invite`, which refuses the duplicate
 * in SQL whatever the client believes; this panel is an echo that saves the
 * coach from finding out after pressing send.
 *
 * ── What a linked invitation does ───────────────────────────────────────────
 * It binds a login to a roster row that already exists. Her matches, video and
 * stats stay exactly where they are — `accept_program_invite` sets
 * `claimed_by_user_id` and writes no match rows at all — and no seat moves:
 * the row has held one since it was added (a seat is a player on the roster).
 *
 * ── The pasted list is a fifth frame, not a second dialog ───────────────────
 * A coach in August has the squad's addresses in a spreadsheet, not in their
 * head, so the field takes a whole block and splits it. That used to live in a
 * separate bulk dialog on Team Home; it is here now because two invite controls
 * on one product are two answers to one question, and this is the page where a
 * coach notices somebody is missing.
 *
 * It stays derived like the rest: **a list is "the field has parsed a chip"**,
 * and that turns off the two things that are single-person questions by nature
 * — the target picker and the tripwire, both of which propose binding ONE login
 * to ONE roster row. Going the other way, a linked invitation keeps a plain
 * single-address field, because that is what it is. No mode, no counter.
 *
 * `linked` and `listed` are never both true, and that is a derivation rather
 * than a guard: `target` is `inviteTarget(picked, listed)`, null while the
 * field is a list, so no writer of the pick can bind one profile to a list.
 * `inviteRequests` builds what the send loop sends; `roster-invite-plan.ts`
 * holds both and `tests/roster-invite-plan.spec.ts` asserts the rule.
 */

/** Whitespace, commas and semicolons all separate addresses in a pasted list. */
const SEPARATORS = /[\s,;]+/;

export function RosterInviteDialog({
  open,
  onOpenChange,
  managedPlayers,
  seats,
  openInviteEmails = [],
  playersCanUpload,
  /** Preselect a row, e.g. from a roster row's "invite to claim" affordance. */
  initialTarget = null,
  /**
   * Prefill the address without preselecting a profile — the Join requests
   * card's "Invite", where the address is all that exists of the person yet.
   *
   * Deliberately not a fourth kind of invitation: it seeds the same field a
   * coach would have typed into, and everything downstream — the tripwire, the
   * seat note, the refusal that offers to link a matching profile — behaves as
   * though they had. `initialTarget` still wins, because an address that came
   * off a profile is the more specific fact about the same field.
   *
   * The dialog reads it once, on mount. A caller that reuses one instance for
   * two different addresses must remount it (`key`) rather than swap the prop.
   */
  initialEmail = "",
  self = null,
  /**
   * Offer the coach the other capability, when the address they have typed is
   * not going to anybody this dialog can bind to.
   *
   * An invitation and a coach-managed profile are different things — email and
   * a login, against a row that exists now with neither (both hold a seat) —
   * and a coach who wanted the second one should not have to send the first and
   * wait. It is an OFFER beside the existing path, never a redirect: "Someone
   * new" plus Send still sends the invitation, unchanged.
   *
   * Only the address crosses over. This dialog collects an address, not a name,
   * so there is no name to carry and none is invented.
   */
  onHandOffToAddPlayer,
  /**
   * The program's live join link, or null. The dialog's second half —
   * "Join link" beside "Email invite" — is `JoinLinkPanel` drawn in place, so
   * the link is managed here rather than in a popover the dialog had to close
   * to open.
   */
  joinLink,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * Staff inviting their own address as a player are offered "Add yourself as
   * a player" instead of `create_program_invite`'s refusal.
   */
  self?: OwnAddressOffer;
  managedPlayers: ManagedPlayer[];
  seats: SeatUsage;
  /**
   * Addresses with an open invitation already. Sending to one again is a
   * RESEND — `create_program_invite` excludes it from the pending count — so
   * it must not be counted as a new seat here either, or the over-cap block
   * below would refuse a resend the database accepts.
   */
  openInviteEmails?: readonly string[];
  /**
   * The program's current upload permission. The dialog states the rule at the
   * moment it becomes true for somebody, so the switch beside that sentence has
   * to be the real setting rather than a copy Settings could contradict later.
   */
  playersCanUpload: boolean;
  initialTarget?: ManagedPlayer | null;
  initialEmail?: string;
  onHandOffToAddPlayer?: (email: string) => void;
  joinLink: TeamJoinLink | null;
}) {
  /**
   * What the coach last picked (the picker, the tripwire, or a refusal's
   * `linkTo`). Never read directly: `target` below is derived from it.
   */
  const [picked, setPicked] = useState<ManagedPlayer | null>(initialTarget);
  const [pickerOpen, setPickerOpen] = useState(false);
  /**
   * Which way in the dialog is showing. Switching keeps everything typed on
   * the email side: the two are halves of one dialog, not a hand-off.
   */
  const [method, setMethod] = useState<"email" | "link">("email");
  const [email, setEmail] = useState(initialTarget?.email ?? initialEmail);
  /**
   * Addresses that have already parsed, held apart from the one being typed.
   * Anything that did NOT parse stays in the field instead — a typo'd roster
   * entry that vanishes is worse than one that stays visible.
   */
  const [emails, setEmails] = useState<string[]>([]);
  const [emailEdited, setEmailEdited] = useState(false);
  const [role, setRole] = useState<"player" | "staff" | "coach">("player");
  const [canUpload, setCanUpload] = useState(playersCanUpload);
  /**
   * The address the coach said to leave alone. Suppresses the tripwire for
   * that address only — typing a different one re-arms it, which is right:
   * "keep separate" was an answer about one person, not a setting.
   */
  const [keptSeparate, setKeptSeparate] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /**
   * The outcome, once there is one. Delivered and undelivered kept apart, not
   * summed: a run that saved four invitations and mailed three is not "4 sent",
   * and a coach told it was would wait for a reply that cannot come.
   * `inviteMember` returns `{ok: true, warning}` on exactly that case so the
   * caller can say so.
   */
  const [sent, setSent] = useState<{
    delivered: string[];
    problems: string[];
  } | null>(null);
  const [pending, start] = useTransition();
  /**
   * The program this invitation is into, named in the title (9b: "Invite to
   * Meridian State"). It is read from the shell's workspace context rather
   * than fetched or prop-drilled — `dashboard/layout.tsx` already resolved it
   * once for this request, and the Roster page only renders this dialog inside
   * a team workspace, so `active.name` is the school.
   */
  const { active } = useWorkspace();
  // The upload rule is the owner's to change; see the switch below. Inviting a
  // coach is the owner's too — `create_program_invite` refuses anyone else — so
  // the Coach card is drawn for the owner only rather than offered and refused.
  const isOwner = active.role === "owner";
  const canChangeUploadPolicy = isOwner;

  const draft = email.trim();
  /**
   * Everything this send would invite: the parsed chips plus a finished address
   * still sitting in the field. That last part matters — nobody expects to
   * press a separator key before pressing Send.
   */
  const addresses = uniqueAddresses([
    ...emails,
    ...(LOOKS_LIKE_EMAIL.test(draft) ? [draft] : []),
  ]);
  /**
   * The field is holding a list rather than an address. This is what turns the
   * single-person questions off, and it goes true at the FIRST chip rather than
   * the second: at one chip the picker would still be offering to bind a link
   * that the next paste could contradict, and there is no honest way to carry a
   * chosen profile across a list.
   */
  const listed = emails.length > 0;

  // Derived, not maintained: a list can carry no target (T26). See
  // `roster-invite-plan.ts`.
  const target = inviteTarget(picked, listed);
  const linked = target !== null;

  // Which makes a typed address the only thing the tripwire can ask about.
  const normalized = listed ? "" : draft.toLowerCase();
  const emailMatch =
    linked || normalized === ""
      ? null
      : (managedPlayers.find(
          (p) => p.email && p.email.trim().toLowerCase() === normalized,
        ) ?? null);
  const showTripwire = emailMatch !== null && normalized !== keptSeparate;

  /**
   * The duplicate the tripwire cannot see: a coach-managed row with no address
   * on file. There is nothing to match a typed address against, and this
   * dialog collects no name — the invitee's name only exists once their
   * account accepts, and it need not match what the coach typed on the row.
   * So instead of guessing, it asks: when one finished address is about to
   * mint a new player and the roster holds rows with no email, name them and
   * offer the link. "Someone new" answers it for that address only, the same
   * way "Keep separate" does.
   */
  const unmailed = managedPlayers.filter((p) => !p.email?.trim());
  const showUnmailedCheck =
    !linked &&
    !listed &&
    role === "player" &&
    LOOKS_LIKE_EMAIL.test(draft) &&
    emailMatch === null &&
    unmailed.length > 0 &&
    normalized !== keptSeparate;

  function reset() {
    setPicked(initialTarget);
    setPickerOpen(false);
    setMethod("email");
    setEmail(initialTarget?.email ?? initialEmail);
    setEmails([]);
    setEmailEdited(false);
    setRole("player");
    setCanUpload(playersCanUpload);
    setKeptSeparate(null);
    setError(null);
    setSent(null);
  }

  /**
   * The one close path. Escape, the overlay click and the shell's own X all
   * reach this through `RosterDialog`'s `onOpenChange`; Cancel and Done call
   * it directly so there is exactly one place that resets — not four callers
   * each remembering to. Reset before telling the parent, so nothing renders
   * an in-between frame with the dialog still mounted and already cleared.
   */
  function close() {
    reset();
    onOpenChange(false);
  }

  /**
   * Pull every complete address out of what was typed or pasted and leave the
   * rest in the field. Deduped against the chips already there AND within the
   * paste itself — a roster copied out of a spreadsheet routinely carries the
   * same address twice, and two chips would spend two seats on one player.
   */
  function absorb(text: string, keepTrailing: boolean) {
    const parts = text.split(SEPARATORS);
    // Mid-typing, the last fragment is not finished being typed; on paste and
    // on Enter, everything in the box is fair game.
    const trailing = keepTrailing ? (parts.pop() ?? "") : "";
    const found = parts.filter((part) => LOOKS_LIKE_EMAIL.test(part));
    const rejected = parts.filter(
      (part) => part.length > 0 && !LOOKS_LIKE_EMAIL.test(part),
    );

    if (found.length > 0) {
      setEmails((current) => uniqueAddresses([...current, ...found]));
    }
    setEmail([...rejected, trailing].filter(Boolean).join(" "));
    setEmailEdited(true);
  }

  function pick(player: ManagedPlayer | null) {
    // A pick while the field is a list would bind nothing now (`target` is
    // derived null) but would come back as the target once the chips are
    // cleared, under an address it was never chosen for. So it is not kept.
    if (listed) return;
    setPicked(player);
    setError(null);
    setKeptSeparate(null);
    if (player) {
      // The address comes off the profile. A coach who recorded a school
      // address gets it back rather than typing it again — and it stays
      // editable, because addresses change between August and September.
      // A row with no address on file keeps whatever was typed: that address
      // is the only one this invitation has, and wiping it would send the
      // coach back to retype it for the profile they just chose.
      // But an address that came off the PREVIOUSLY chosen row is that
      // person's, not something the coach typed, and must not follow them.
      if (player.email) {
        setEmail(player.email);
        setEmailEdited(false);
      } else if (target?.email && !emailEdited) {
        setEmail("");
      }
      // A roster row is a player. `create_program_invite` refuses any other
      // role for a targeted invitation, so the control states the rule rather
      // than offering a choice that would be rejected.
      setRole("player");
    }
  }

  function submit() {
    if (addresses.length === 0) return;
    setError(null);
    start(async () => {
      // The permission first, because it is the rule the invitations are about
      // to be sent under. A failure here stops the run: sending a squad an
      // invitation on terms the coach just declined is worse than sending none.
      if (
        role === "player" &&
        canChangeUploadPolicy &&
        canUpload !== playersCanUpload
      ) {
        const permission = await setPlayersCanUpload(canUpload);
        if (!permission.ok) {
          setError(permission.error);
          return;
        }
      }

      // Sequential, not parallel: `create_program_invite` upserts on the
      // one-open-invite index, and a pasted list that survived dedupe with two
      // spellings of one address would otherwise race itself for that row.
      const delivered: string[] = [];
      const problems: string[] = [];

      const requests = inviteRequests(addresses, picked, listed);
      for (let i = 0; i < requests.length; i++) {
        const { email: address, playerId } = requests[i];
        const result = await inviteMember({ email: address, role, playerId });

        // A refusal is a question to answer, not a hiccup to log, so it stops
        // the run either way. Where it is REPORTED depends on whether anything
        // has happened yet.
        if (!result.ok) {
          // The tripwire named the row this should have attached to. Select it
          // and let the coach press send again, rather than making them find it.
          // Against a list `pick` keeps nothing (see there), so the refusal
          // stays a refusal and names its address below.
          if (result.linkTo) {
            const match = managedPlayers.find(
              (p) => p.profileId === result.linkTo?.profileId,
            );
            if (match) pick(match);
          }

          // Nothing has gone out: keep the coach in the form, which is where
          // the answer is — the tripwire has just selected a row, and pressing
          // send again is the next move. With a list in the field nothing was
          // selected, so the address is named instead: "already on this roster
          // without an account" beside twelve chips does not say which one.
          if (delivered.length === 0 && problems.length === 0) {
            setError(listed ? `${address} — ${result.error}` : result.error);
            return;
          }

          // Otherwise part of the list is already real, so the dialog owes a
          // receipt — and the refusal has to be a line ON it, because the form
          // that would have shown it is no longer the thing being rendered.
          const untried = addresses.slice(i + 1);
          problems.push(
            `${address} — ${result.error}${
              untried.length > 0
                ? ` Nothing was sent to ${untried.join(", ")}.`
                : ""
            }`,
          );
          setEmails([]);
          setEmail("");
          setSent({ delivered, problems });
          return;
        }

        // The warning describes the failure, not who it happened to, and in a
        // list of nine that is the only part a coach needs. Named here.
        if (result.warning) problems.push(`${address} — ${result.warning}`);
        else delivered.push(address);
      }

      setEmails([]);
      setEmail("");
      setSent({ delivered, problems });
    });
  }

  const remaining = Math.max(0, seats.seats - seats.used - seats.pending);
  // Seats this send would newly take: only somebody NEW invited as a player
  // reserves one (a claim's row already holds its seat, staff hold none), and
  // a resend to an address already holding a reservation takes nothing more.
  const held = new Set(openInviteEmails.map((e) => e.toLowerCase()));
  const newSeats =
    linked || role !== "player"
      ? 0
      : addresses.filter((a) => !held.has(a.toLowerCase())).length;
  // A pasted list larger than what is free used to read "24 → 27 / 25" with no
  // warning, send the first address and refuse the rest one by one. Refused
  // here instead, before anything is sent — the database still re-checks.
  const overCap = newSeats > remaining;
  // A player invitation to the viewer's own address: the database refuses it
  // ("that person is already on this roster"), so the dialog offers the door
  // that works. Staff and coach invitations keep the refusal — there is no
  // inviting yourself into a role. Advisory, like every note in this dialog:
  // it adds no condition to `ready`, and Send pressed anyway gets the
  // database's own sentence beside this one.
  const ownAddress =
    role === "player" && addresses.some((a) => isOwnAddress(self, a));
  const ready = addresses.length > 0 && !pending && !overCap;
  /**
   * The pair is offered only where both halves apply: not on the receipt, and
   * not when the dialog was opened for one roster row ("Invite to claim") —
   * a join link cannot bind a login to a chosen profile.
   */
  const showMethods = sent === null && initialTarget === null;
  const onLink = showMethods && method === "link";
  /**
   * On the form only, and hidden when there is nobody to target or while a list
   * is in the field.
   */
  const showPicker =
    !onLink && sent === null && managedPlayers.length > 0 && !listed;
  // `pickerOpen` outlives a hidden picker, so Esc asks whether it is on screen.
  const listOpen = pickerOpen && showPicker;

  return (
    <RosterDialog
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(next) : close())}
      onEscapeKeyDown={(event) => {
        // The first Esc closes the open list; the next one closes the dialog.
        if (!listOpen) return;
        event.preventDefault();
        setPickerOpen(false);
      }}
      title={`Invite to ${active.name}`}
      description={
        showMethods
          ? "Send an email invitation, or share one link with the whole squad."
          : "Link the invite to a player you've added, or start fresh."
      }
      footer={
        sent || onLink ? (
          <>
            <div className="flex-1" />
            <button
              type="button"
              className={advButton("primary")}
              onClick={close}
            >
              Done
            </button>
          </>
        ) : (
          <>
            <div className="flex-1" />
            <button
              type="button"
              className={advButton("outline")}
              onClick={close}
            >
              Cancel
            </button>
            <button
              type="button"
              className={advButton("primary")}
              disabled={!ready}
              onClick={submit}
            >
              {pending && (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              )}
              {/* Counted, so the number sent is agreed before it is sent —
                  a pasted list is exactly where a coach cannot tell at a
                  glance whether the box holds nine addresses or ten. */}
              {addresses.length > 1
                ? `Send ${addresses.length} invites`
                : "Send invite"}
            </button>
          </>
        )
      }
    >
      {showMethods && (
        <MethodPills
          label="How to invite"
          value={method}
          onValueChange={setMethod}
          options={[
            { value: "email", label: "Email invite", icon: Mail },
            { value: "link", label: "Join link", icon: LinkIcon },
          ]}
        />
      )}

      {/* Mounted for as long as the pair is offered and hidden while the other
          half shows, never unmounted on a switch: the panel holds the rung
          just chosen and a link just minted until the refresh that confirms
          them, and a remount would reseed from the stale `joinLink` and offer
          to mint a second one. */}
      {showMethods && (
        <div role="tabpanel" aria-label="Join link" hidden={!onLink}>
          <JoinLinkPanel
            variant="dialog"
            programId={active.id}
            programName={active.name}
            joinLink={joinLink}
            role={active.role}
            playersCanUpload={playersCanUpload}
            seats={seats}
          />
        </div>
      )}

      {onLink ? null : sent ? (
        <>
          {sent.delivered.length > 0 && (
            <p className="text-[12px] leading-[1.6] text-[var(--ink-700)]">
              {sent.delivered.length === 1
                ? `Invitation sent to ${sent.delivered[0]}. It lasts 14 days.`
                : `${sent.delivered.length} invitations sent. They last 14 days, and you can resend any of them from this page.`}
            </p>
          )}
          {/* One line per address that did not come out clean — a saved
              invitation whose mail bounced, or the refusal that stopped the
              run. Named individually, because "one of these failed" is not
              something a coach can act on. */}
          {sent.problems.map((problem) => (
            <DialogProblem key={problem} message={problem} />
          ))}
        </>
      ) : (
        <div
          role={showMethods ? "tabpanel" : undefined}
          aria-label={showMethods ? "Email invite" : undefined}
          className="flex flex-col gap-[18px]"
        >
          {/* 7a lives here. Hidden entirely when there is nobody to target —
              a picker offering one option is a control that asks a question
              with no alternatives — and while a list is in the field, because
              a targeted invitation binds one login to one row and nine
              addresses have no one row to bind to. */}
          {showPicker && (
            <InviteTargetPicker
              players={managedPlayers}
              selected={target}
              open={pickerOpen}
              onOpenChange={setPickerOpen}
              onSelect={pick}
            />
          )}

          <SettingsField
            label={listed ? "Emails" : "Email"}
            required
            hint={
              linked && !emailEdited && target?.email
                ? "From their profile — edit if it has changed"
                : linked
                  ? undefined
                  : "One address, or paste a list"
            }
          >
            {/* The chips sit above the rule rather than inside it: this field
                is the settings underline input, not a bordered box, and a row
                of pills threaded through a 1px rule reads as debris on it. */}
            {listed && (
              <span className="flex flex-wrap gap-1.5 pb-0.5">
                {emails.map((address) => (
                  <span
                    key={address}
                    className="inline-flex items-center gap-1.5 rounded-[var(--radius-pill)] bg-[var(--surface-subtle)] py-1 pr-1.5 pl-2.5 font-mono text-[11px] text-[var(--ink-700)]"
                  >
                    {address}
                    <ChromeTooltip label="Remove" onEscapeKeyDown={close}>
                      <button
                        type="button"
                        aria-label={`Remove ${address}`}
                        onClick={(event) => {
                          // `SettingsField` is a <label>, so a click in here
                          // would otherwise also land on the input behind it.
                          event.preventDefault();
                          setEmails((current) =>
                            current.filter((item) => item !== address),
                          );
                        }}
                        className="cursor-pointer rounded-full p-0.5 text-[var(--ink-400)] transition-colors duration-[var(--duration-hover)] hover:text-[var(--ink-900)]"
                      >
                        <X className="size-3" strokeWidth={1.5} aria-hidden />
                      </button>
                    </ChromeTooltip>
                  </span>
                ))}
              </span>
            )}
            <SettingsUnderlineInput
              /* `text`, not `email`: a pasted block is several addresses and a
                 browser validating it as one would mark the field invalid for
                 the whole time it takes to split. The split is the check. */
              type="text"
              aria-required
              inputMode="email"
              value={email}
              placeholder={listed ? "Add another" : "name@school.edu"}
              onChange={(event) => {
                // A linked invitation is one address by definition, so the
                // field stays plain there — splitting it would offer to send
                // a second invitation nothing could bind.
                if (linked) {
                  setEmail(event.target.value);
                  setEmailEdited(true);
                  return;
                }
                absorb(event.target.value, true);
              }}
              onPaste={(event) => {
                if (linked) return;
                event.preventDefault();
                absorb(
                  `${email} ${event.clipboardData.getData("text")} `,
                  false,
                );
              }}
              onKeyDown={(event) => {
                if (linked) return;
                if (event.key === "Enter") {
                  event.preventDefault();
                  absorb(`${email} `, false);
                }
                // Backspace on an empty field takes the last chip back, the
                // way it does in every address field people already use.
                if (
                  event.key === "Backspace" &&
                  email === "" &&
                  emails.length > 0
                ) {
                  setEmails((current) => current.slice(0, -1));
                }
              }}
            />
          </SettingsField>

          {/* The hand-off. Quiet blue text in the DS's footer-left register,
              sat under the field whose contents it would carry, because that
              address is the only reason it is on screen.
    
              Three conditions, and each one is the same rule from a different
              side: it is only ever offered when this invitation would MINT a
              profile rather than bind one.
                · `!linked`   — a chosen profile already exists; adding a second
                                coach-managed row for that person is the exact
                                duplicate the picker exists to prevent.
                · `draft`     — with nothing typed there is no address to carry,
                                and Add player is one click away in the header.
                · `!listed`   — a pasted squad is many people; handing one draft
                                address to a form that creates ONE row would
                                silently drop the rest.
              Nothing here touches `addresses`, `ready` or `submit`: Send still
              does what it did. */}
          {onHandOffToAddPlayer && !linked && !listed && draft !== "" && (
            <button
              type="button"
              onClick={() => {
                /* Through `close()`, not past it. The header's hand-off flips
                   `inviting` itself, which would otherwise make this the one
                   caller that leaves without resetting — and this dialog stays
                   MOUNTED, so what it kept would still be here next time. The
                   address it kept is the one the coach is about to add as a
                   coach-managed row: reopening Invite would offer to send an
                   invitation to somebody who now has a profile, which is the
                   second identity the picker exists to prevent. Read `draft`
                   first; `close()` clears it. */
                const address = draft;
                close();
                onHandOffToAddPlayer(address);
              }}
              className={`${TEXT_ACTION_CLASS} -mt-1 self-start text-left`}
            >
              Add a coach-managed profile instead &rarr;
            </button>
          )}

          {linked ? (
            /* 7b: the role is a fact, not a choice. */
            <div className="flex flex-col gap-1.5">
              <span className="text-[11px] text-[var(--ink-600)]">Role</span>
              <div className="flex items-center gap-2">
                <RolePill role="player" />
                <span className="text-[11px] text-[var(--ink-600)]">
                  set by the profile
                </span>
              </div>
            </div>
          ) : (
            <RoleChoice columns={isOwner ? 3 : 2} layout="stack">
              <RoleCard
                checked={role === "player"}
                onSelect={() => setRole("player")}
                title="Player"
                detail="Joins the roster and sees their own matches"
              />
              <RoleCard
                checked={role === "staff"}
                onSelect={() => setRole("staff")}
                title="Staff"
                detail={roleNote("staff", active)}
              />
              {isOwner && (
                <RoleCard
                  checked={role === "coach"}
                  onSelect={() => setRole("coach")}
                  title="Coach"
                  detail={roleNote("coach", active)}
                />
              )}
            </RoleChoice>
          )}

          {/* The permission these invitations arrive under, stated at the
              moment it becomes true for somebody and settable there. Staff are
              not covered by it — they may always upload for anyone — so the
              row appears only when players are what is being invited.
              Changing it is the owner's alone (`update_program_settings`
              refuses anyone else), so other staff see the switch locked. */}
          {role === "player" && (
            <div className="flex items-center gap-3 rounded-[var(--radius-element)] bg-[var(--surface-subtle)] px-3 py-2.5">
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-[12px] text-[var(--ink-900)]">
                  Let players send their own video
                </span>
                <span className="text-[11px] leading-[1.5] text-[var(--ink-600)]">
                  {canUpload
                    ? "On. Their uploads come out of the program's hours."
                    : "Off. Their matches still appear when you send them."}
                  {!canChangeUploadPolicy && " Only the owner can change this."}
                </span>
              </span>
              <span className="ml-auto">
                <AdvSwitch
                  checked={canUpload}
                  onCheckedChange={setCanUpload}
                  disabled={!canChangeUploadPolicy}
                  label="Let players send their own video"
                />
              </span>
            </div>
          )}

          {showTripwire && emailMatch && (
            <DialogInfoRow
              tone="blue"
              icon={
                <AlertCircle
                  className="size-3.5"
                  strokeWidth={1.5}
                  aria-hidden
                />
              }
            >
              <span className="block">
                <b className="font-medium text-[var(--ink-900)]">
                  This email is on {emailMatch.name}
                </b>{" "}
                — coach-managed,{" "}
                {emailMatch.matchesPlayed === 0 ? (
                  "no matches yet"
                ) : (
                  <>
                    <span className="tabular">{emailMatch.matchesPlayed}</span>{" "}
                    {emailMatch.matchesPlayed === 1 ? "match" : "matches"}
                  </>
                )}
                . Link the invite to that profile instead of creating a new one?
              </span>
              <span className="mt-2 flex items-center gap-3.5">
                <button
                  type="button"
                  onClick={() => pick(emailMatch)}
                  className={TEXT_ACTION_CLASS}
                >
                  Link to {emailMatch.name}
                </button>
                <button
                  type="button"
                  onClick={() => setKeptSeparate(normalized)}
                  className="cursor-pointer text-[11px] text-[var(--ink-600)] transition-colors hover:text-[var(--ink-900)]"
                >
                  Keep separate
                </button>
              </span>
            </DialogInfoRow>
          )}

          {showUnmailedCheck && (
            <DialogInfoRow
              tone="blue"
              icon={
                <AlertCircle
                  className="size-3.5"
                  strokeWidth={1.5}
                  aria-hidden
                />
              }
            >
              <span className="block">
                <b className="font-medium text-[var(--ink-900)]">
                  Is this for someone already on your roster?
                </b>{" "}
                {unmailed.length === 1 ? (
                  <>
                    {unmailed[0].name} has no email on file. Link the invite so
                    their profile and matches stay with them.
                  </>
                ) : (
                  <>
                    <span className="tabular">{unmailed.length}</span> players
                    have no email on file. Link the invite to one of them so
                    their profile and matches stay with them.
                  </>
                )}
              </span>
              <span className="mt-2 flex items-center gap-3.5">
                <button
                  type="button"
                  onClick={() =>
                    unmailed.length === 1
                      ? pick(unmailed[0])
                      : setPickerOpen(true)
                  }
                  className={TEXT_ACTION_CLASS}
                >
                  {unmailed.length === 1
                    ? `Link to ${unmailed[0].name}`
                    : "Choose a player"}
                </button>
                <button
                  type="button"
                  onClick={() => setKeptSeparate(normalized)}
                  className="cursor-pointer text-[11px] text-[var(--ink-600)] transition-colors hover:text-[var(--ink-900)]"
                >
                  Someone new
                </button>
              </span>
            </DialogInfoRow>
          )}

          {ownAddress && self && (
            <OwnAddressNotice onAddSelf={self.onAddSelf} />
          )}

          <DialogProblem message={error} />

          {linked ? (
            <SeatNote
              icon={
                <Link2 className="size-3.5" strokeWidth={1.5} aria-hidden />
              }
              lead="No new seat."
              seats={seats}
            >
              {target.name.split(" ")[0]} already holds one.{" "}
              {target.matchesPlayed > 0 ? (
                <>
                  Their <span className="tabular">{target.matchesPlayed}</span>{" "}
                  {target.matchesPlayed === 1 ? "match" : "matches"}, video and
                  stats stay on this row
                </>
              ) : (
                <>This row stays exactly as it is</>
              )}{" "}
              — the login binds to it when they accept.
            </SeatNote>
          ) : role !== "player" ? (
            /* Staff and coaches hold no seat: seats count players on the roster. */
            <DialogInfoRow
              icon={
                <Users className="size-3.5" strokeWidth={1.5} aria-hidden />
              }
            >
              <strong className="font-medium text-[var(--ink-900)]">
                No seat used.
              </strong>{" "}
              Seats count players on the roster; staff and coaches don&rsquo;t
              take one.
            </DialogInfoRow>
          ) : (
            <SeatNote
              icon={
                <Users className="size-3.5" strokeWidth={1.5} aria-hidden />
              }
              lead={
                overCap
                  ? remaining === 0
                    ? "No seats free."
                    : `Only ${remaining} ${remaining === 1 ? "seat is" : "seats are"} free.`
                  : newSeats === 0 && addresses.length > 0
                    ? "No new seat."
                    : newSeats > 1
                      ? `Uses ${newSeats} seats now.`
                      : "Uses a seat now."
              }
              seats={seats}
              // Never draw more than fit: the boxes stop at the cap, and the
              // sentence carries the overflow.
              adding={
                overCap
                  ? 0
                  : newSeats === 0 && addresses.length > 0
                    ? 0
                    : Math.max(1, newSeats)
              }
            >
              {overCap ? (
                <>
                  This would invite <span className="tabular">{newSeats}</span>{" "}
                  new {newSeats === 1 ? "player" : "players"}. Remove{" "}
                  <span className="tabular">{newSeats - remaining}</span> from
                  the list, or free a seat by removing a player or revoking an
                  invitation.
                </>
              ) : newSeats === 0 && addresses.length > 0 ? (
                "This address already holds one — sending again is a resend."
              ) : (
                <>
                  {newSeats > 1 ? "They are" : "It is"} held while the
                  invitation is open and freed if you revoke it.
                </>
              )}
            </SeatNote>
          )}
        </div>
      )}
    </RosterDialog>
  );
}
