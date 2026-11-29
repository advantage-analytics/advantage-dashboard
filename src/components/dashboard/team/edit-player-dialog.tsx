"use client";

import { useEffect, useId, useState, useTransition } from "react";
import { Info, Loader2, Trash2, Users } from "lucide-react";
import {
  SettingsField,
  SettingsUnderlineInput,
} from "@/components/dashboard/settings/settings-card";
import { ConfirmAside, ConfirmProse, Em } from "@/components/ui/confirm-dialog";
import { advButton } from "@/lib/ui/adv-button";
import {
  archiveProgramPlayer,
  getProgramPlayerFields,
  updateProgramPlayer,
  type PlayerFields,
} from "@/components/dashboard/team/roster-actions";
import {
  DialogInfoRow,
  DialogProblem,
  RosterDialog,
} from "@/components/dashboard/team/dialog-shell";
import {
  PlayerMenuField,
  RosterNote,
  backhandOptions,
  classYearOptions,
  handOptions,
  lineupSpotOptions,
  spotHeldNote,
  spotHolders,
} from "@/components/dashboard/team/player-fields";
import type { RosterSquadMember } from "@/lib/data/team-roster-server";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import { mayRemoveStaffProfile } from "./add-self-dialog";

/**
 * Correct a roster row — the other half of Add player.
 *
 * A coach types a squad in at the start of a season and gets a surname wrong,
 * or a freshman moves up to #3 in October. Until now the only repairs the page
 * offered were merge and remove, which are both about rows that should not
 * exist rather than rows that are slightly wrong.
 *
 * ── The fields come from the database, not from the row on screen ────────────
 * The table's `RosterMember` looks like everything this form needs and is the
 * wrong source for two of the five. `program_roster_full` returns
 * `coalesce(pp.email, u.email)` and `coalesce(pp.class_year, u.class)`, which
 * is right for a roster — a claimed player's login address is better than a
 * blank — and wrong for an editor, because saving it would copy a personal
 * login address into `program_players.email`, the column the duplicate
 * tripwire and the invite flow both key on. So the dialog opens empty and
 * fills in from `getProgramPlayerFields`, and Save is unavailable until it
 * does. A form that could be submitted before the read lands is a form that
 * can write the props it was seeded with.
 *
 * ── All five, every time ────────────────────────────────────────────────────
 * `update_program_player` overwrites the whole row and its optional parameters
 * default to NULL, so a field this form did not send is a field it cleared.
 * Every one is held in state and passed on every save; see the action for the
 * longer note.
 *
 * ── Two ways this can refuse ────────────────────────────────────────────────
 * A lineup spot somebody else holds is not one of them: spots are shareable on
 * purpose and the note beside the field says so, in the same words Add player
 * uses. What does refuse is a repeated email — a partial unique index, turned
 * into a sentence by the action — and a row that has left the roster since this
 * opened, which ends the dialog rather than offering a retry there is nothing
 * left to retry against.
 *
 * ── Remove, where the page asks for it ──────────────────────────────────────
 * With `onRemoved`, the footer's left slot carries **Remove from roster** — the
 * roster row menu's own row, on the one surface the player profile
 * has for this player. It rests grey and turns `--danger` on hover and focus
 * (DS › Dropdown / Menu, destructive rows), and it does not remove: it swaps
 * the dialog to a confirm step, and red stands only on that step's button.
 * The drawer removes in one click; here the page the coach is standing on
 * goes with the player, so the step says so before it happens.
 *
 * Whether the player signs in for themselves comes from the roster row
 * (`userId`), not the fields read, so Remove does not wait on a form it does
 * not use — and `archive_program_player` also releases a claimed profile's
 * seat, the one consequence the drawer's line leaves out.
 */
export function EditPlayerDialog({
  member,
  roster,
  onOpenChange,
  onRemoved,
  startAt = "edit",
}: {
  /** The row being edited, or null when closed. */
  member: RosterSquadMember | null;
  /** Everyone on the roster, so the lineup-spot note can name who else holds one. */
  roster: RosterSquadMember[];
  onOpenChange: (open: boolean) => void;
  /**
   * Offers Remove from roster, and runs once the player is archived — the
   * profile page navigates away, since the page it is on now names nobody.
   * Absent where another surface already carries Remove (the roster row's menu).
   */
  onRemoved?: () => void;
  /**
   * Open on the Remove confirm step rather than the form — the profile's ⋯
   * menu carries Remove from roster as its own row. Back still reaches the
   * form. Only meaningful alongside `onRemoved`.
   */
  startAt?: "edit" | "confirm";
}) {
  // A staff-held profile is removed under `archive_program_player`'s ladder,
  // not by any staff member — so the Remove slot follows the same rule the
  // drawer's menu does, rather than offering a button the function refuses.
  const { active, viewer } = useWorkspace();
  const mayRemove =
    !member?.staffRole ||
    mayRemoveStaffProfile(
      active.role,
      member.staffRole,
      member.userId === viewer.id,
    );
  const [fields, setFields] = useState<PlayerFields | null>(null);
  const [error, setError] = useState<string | null>(null);
  const proseId = useId();
  /** Terminal: the row is not on this roster, so there is nothing to save to. */
  const [gone, setGone] = useState(false);
  const [pending, start] = useTransition();
  const [step, setStep] = useState<"edit" | "confirm">(startAt);
  /**
   * Terminal like `gone`, but a success: the archive landed and `onRemoved` is
   * navigating. Held so the buttons stay disabled between the transition
   * ending and the page going, rather than re-enabling for a frame.
   */
  const [removed, setRemoved] = useState(false);

  /**
   * Cleared when the dialog changes rows, and when it closes.
   *
   * Adjusted DURING render for the reason `merge-profiles-dialog` records: an
   * effect would paint one player's details over another's for a frame. The
   * empty-string case is what makes closing a reset — the parent drops the
   * member on close, so reopening the *same* player still runs this and reads
   * the row again rather than showing whatever was typed and abandoned.
   */
  const profileId = member?.profileId ?? "";
  const [lastProfileId, setLastProfileId] = useState(profileId);
  if (profileId !== lastProfileId) {
    setLastProfileId(profileId);
    setFields(null);
    setError(null);
    setGone(false);
    setStep(startAt);
    setRemoved(false);
  }

  useEffect(() => {
    if (profileId === "") return;
    // `live` guards the slow-early-response race: close one row and open
    // another quickly, and the first reply must not fill in the second's form.
    let live = true;
    getProgramPlayerFields(profileId)
      .then((result) => {
        if (!live) return;
        if (result.ok) {
          setFields(result.fields);
          return;
        }
        setError(result.error);
        setGone(result.gone);
      })
      // A server action *rejects* rather than resolving when the request never
      // completes — a dropped connection, a deploy mid-flight. Without this the
      // dialog keeps the "Reading …" placeholder forever, because that state is
      // exactly "no fields, no error, not gone", and Save never enables. Not
      // `gone`: the row may be perfectly fine and the network is not.
      .catch(() => {
        if (!live) return;
        setError("Couldn't reach the server. Close this and try again.");
      });
    return () => {
      live = false;
    };
  }, [profileId]);

  // Staff rows have no profile to edit — `program_roster_full` only fills
  // `profile_id` for players — so the menu never offers this for one.
  if (!member || member.profileId === null) return null;

  /** One patch helper, so the fields cannot drift into five setters. */
  function edit<K extends keyof PlayerFields>(key: K, value: PlayerFields[K]) {
    setFields((current) =>
      current === null ? current : { ...current, [key]: value },
    );
  }

  const busy = pending || removed;
  const confirming = step === "confirm";

  function goTo(next: "edit" | "confirm") {
    setError(null);
    setStep(next);
  }

  function close() {
    if (busy) return;
    onOpenChange(false);
  }

  const ready =
    fields !== null &&
    !gone &&
    fields.firstName.trim() !== "" &&
    fields.lastName.trim() !== "";

  // Excluding this row is the whole point of the exclusion: the note is about
  // who *else* is on the line, and the coach can already see whose row this is.
  const spot = fields?.lineupSpot ?? "";
  const spotTakenBy = spotHolders(roster, spot, member.profileId);
  const spotNote =
    spotTakenBy.length === 0 ? null : spotHeldNote(spotTakenBy, spot);

  function submit() {
    if (!fields) return;
    setError(null);
    start(async () => {
      // Wrapped because a rejected save is the one failure the coach must not
      // read as "nothing happened": the request may have committed before the
      // connection went. Say so rather than leaving a silent form.
      let result: Awaited<ReturnType<typeof updateProgramPlayer>>;
      try {
        result = await updateProgramPlayer({
          profileId,
          firstName: fields.firstName.trim(),
          lastName: fields.lastName.trim(),
          classYear: fields.classYear || null,
          lineupSpot: fields.lineupSpot ? Number(fields.lineupSpot) : null,
          email: fields.email.trim() || null,
          hand: fields.hand || null,
          backhand: fields.backhand || null,
        });
      } catch {
        setError(
          "Couldn't reach the server, so this may or may not have saved. Reload the page to check.",
        );
        return;
      }

      if (!result.ok) {
        setError(result.error);
        // No retry offered on a row that is gone: the form below goes away and
        // the only thing left is to close and reload.
        if (result.gone) setGone(true);
        return;
      }

      onOpenChange(false);
    });
  }

  function remove() {
    setError(null);
    start(async () => {
      let result: Awaited<ReturnType<typeof archiveProgramPlayer>>;
      try {
        result = await archiveProgramPlayer(profileId);
      } catch {
        setError(
          "Couldn't reach the server, so they may or may not have been removed. Reload the page to check.",
        );
        return;
      }
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setRemoved(true);
      onRemoved?.();
    });
  }

  return (
    <RosterDialog
      describedBodyId={confirming ? proseId : undefined}
      open
      onOpenChange={(next) => {
        // `close()` is a no-op while the save is in flight, so Escape and the
        // overlay leave the dialog open rather than half-closing it.
        if (!next) close();
      }}
      title={
        confirming ? `Remove ${member.name} from the roster?` : "Edit player"
      }
      description={
        confirming
          ? "They come off the lineup and out of the team's lists."
          : gone
            ? "Nothing was changed. Reload the page to see the current squad."
            : "Their name, class year, lineup spot and the address on this profile. Matches already recorded stay with this player."
      }
      footer={
        confirming ? (
          <>
            <div className="flex-1" />
            <button
              type="button"
              className={advButton("outline")}
              disabled={busy}
              onClick={() => goTo("edit")}
            >
              Back
            </button>
            <button
              type="button"
              className={advButton("danger-solid")}
              disabled={busy}
              onClick={remove}
            >
              {busy && (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              )}
              Remove from roster
            </button>
          </>
        ) : gone ? (
          <>
            <div className="flex-1" />
            <button
              type="button"
              className={advButton("outline")}
              onClick={close}
            >
              Close
            </button>
          </>
        ) : (
          <>
            {onRemoved && mayRemove && (
              <button
                type="button"
                disabled={busy}
                onClick={() => goTo("confirm")}
                className="group -ml-2 inline-flex h-9 cursor-pointer items-center gap-[7px] rounded-[var(--radius-button)] px-2 text-[12px] text-[var(--ink-700)] transition-colors duration-[var(--duration-hover)] hover:bg-[var(--surface-subtle)] hover:text-[var(--danger)] focus-visible:bg-[var(--surface-subtle)] focus-visible:text-[var(--danger)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50"
              >
                <Trash2
                  className="size-[13px] shrink-0 text-[var(--ink-400)] transition-colors duration-[var(--duration-hover)] group-hover:text-[var(--danger)] group-focus-visible:text-[var(--danger)]"
                  strokeWidth={1.5}
                  aria-hidden
                />
                Remove from roster
              </button>
            )}
            <div className="flex-1" />
            <button
              type="button"
              className={advButton("outline")}
              disabled={busy}
              onClick={close}
            >
              Cancel
            </button>
            <button
              type="button"
              className={advButton("primary")}
              disabled={!ready || busy}
              onClick={submit}
            >
              {busy && (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              )}
              Save changes
            </button>
          </>
        )
      }
    >
      {confirming ? (
        <>
          <ConfirmProse id={proseId}>
            <p>
              Their <Em>matches</Em> stay on the <Em>program&apos;s record</Em>,
              still attributed to this profile, and adding them again offers to
              restore it.
              {member.userId !== null &&
                (member.staffRole !== null ? (
                  <>
                    {" "}
                    Only the player profile goes — they keep their place on the
                    team&apos;s staff.
                  </>
                ) : (
                  <>
                    {" "}
                    Because they sign in for themselves, they also lose access
                    to the team.
                  </>
                ))}
            </p>
            <ConfirmAside>
              You&apos;ll land back on the roster — this profile page closes
              with them.
            </ConfirmAside>
          </ConfirmProse>
          <DialogProblem message={error} />
        </>
      ) : gone ? (
        <DialogProblem message={error} />
      ) : fields === null ? (
        /* Nothing to fill in yet, and deliberately no placeholder values: the
           row on screen is not this form's source. */
        <p className="flex items-center gap-2 py-2 text-[12px] text-[var(--ink-500)]">
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          Reading {member.name}&apos;s details…
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4">
            <SettingsField label="First name" required>
              <SettingsUnderlineInput
                aria-required
                value={fields.firstName}
                disabled={busy}
                onChange={(event) => edit("firstName", event.target.value)}
              />
            </SettingsField>
            <SettingsField label="Last name" required>
              <SettingsUnderlineInput
                aria-required
                value={fields.lastName}
                disabled={busy}
                onChange={(event) => edit("lastName", event.target.value)}
              />
            </SettingsField>
          </div>

          <div className="grid grid-cols-2 gap-4">
            {/* The option builders keep a stored value outside the list as
                its own row, so opening the dialog cannot silently change it
                to "Not set". */}
            <PlayerMenuField
              label="Class year"
              value={fields.classYear}
              options={classYearOptions(fields.classYear)}
              disabled={busy}
              onChange={(value) => edit("classYear", value)}
            />
            <PlayerMenuField
              label="Lineup spot"
              value={fields.lineupSpot}
              options={lineupSpotOptions(fields.lineupSpot)}
              disabled={busy}
              onChange={(value) => edit("lineupSpot", value)}
            />
          </div>

          <RosterNote icon={Users} note={spotNote} />

          {/* For a claimed player this is their own Settings value — one
              cell, so saving here changes what they see there. */}
          <div className="grid grid-cols-2 gap-4">
            <PlayerMenuField
              label="Hand"
              value={fields.hand}
              options={handOptions(fields.hand)}
              disabled={busy}
              onChange={(value) => edit("hand", value)}
            />
            <PlayerMenuField
              label="Backhand"
              value={fields.backhand}
              options={backhandOptions(fields.backhand)}
              disabled={busy}
              onChange={(value) => edit("backhand", value)}
            />
          </div>

          <SettingsField
            label="Email"
            hint={
              fields.claimed
                ? "Optional"
                : "Optional — so they can claim this profile later"
            }
          >
            <SettingsUnderlineInput
              type="email"
              value={fields.email}
              placeholder="name@school.edu"
              disabled={busy}
              onChange={(event) => edit("email", event.target.value)}
            />
          </SettingsField>

          <DialogProblem message={error} />

          {fields.claimed && (
            <DialogInfoRow
              icon={<Info className="size-3.5" strokeWidth={1.5} aria-hidden />}
            >
              This player signs in for themselves. The address above is the one
              on their roster row, not the one they log in with — the roster
              falls back to their login address when this is empty, and changing
              it here does not change how they sign in.
            </DialogInfoRow>
          )}
        </>
      )}
    </RosterDialog>
  );
}
