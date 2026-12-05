"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { parseTypedName } from "@/lib/data/person-name-case";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/auth/safe-next";
import { takePlanIntentHref } from "@/lib/billing/plan-intent-server";
import { clearReferral, referralPlanHref } from "@/lib/billing/referral-server";
import { joinTokenFromPath } from "@/lib/services/programs/join-links";
import {
  ACQUISITION_DETAIL_MAX,
  isAcquisitionSource,
  isRecordingSource,
  resolveDestination,
  type AcquisitionSource,
  type OnboardingChoice,
  type RecordingSource,
} from "./answers";
import {
  GUARDIAN_PLAYER_NAME_MAX,
  isGuardianClassYear,
} from "./guardian-options";
import { insertLegalAcceptances } from "@/lib/legal/acceptance-server";
import { AGE_REFUSAL, DOB_ERROR, ageAllows, ageBand } from "./age";

/**
 * What each resolution writes: the persona `role`.
 *
 * `role` is the persona vocabulary (player, coach, parent, academy): play →
 * player, coach → coach, junior → parent. Onboarding is the only writer —
 * Settings no longer edits it. Persona only — entitlement lives in
 * `users.plan` and team roles in `program_members`; neither is touched here.
 *
 * Where each resolution lands is `resolveDestination` in `answers.ts`, which
 * also routes a solo player by their recording-source answer. This table's
 * own keys remain the allowlist for `choice`.
 */
const RESOLUTION: Record<OnboardingChoice, { role: "player" | "coach" }> = {
  coach: { role: "coach" },
  college: { role: "player" },
  solo: { role: "player" },
};

/**
 * The name step's two fields (screen 1.2), as both resolutions receive them.
 *
 * The name is carried in client state from the first screen and written by
 * whichever action finishes the flow, never on its own: a person who types a
 * name and closes the tab has changed nothing, and is asked again next visit
 * with empty fields — the design's rule that the fields never prefill, from
 * the OAuth profile or from anywhere else. (One exception, decided 2026-10-11:
 * the join-link name step opens on the name a coach already put on this
 * person's roster row — see `OnboardingFlow`'s `join` prop.) `parseTypedName` re-applies the
 * blur casing and rejects a blank, so what is stored is what was seen and a
 * `""` never lands in a nullable column. Overwrites whatever
 * `handle_new_user` split out of the Google profile at signup, which is the
 * point: that string is the fallback for accounts that never see this screen.
 */
function parseNamePair(input: {
  firstName?: unknown;
  lastName?: unknown;
}): { first_name: string; last_name: string } | null {
  const first = parseTypedName(input?.firstName);
  const last = parseTypedName(input?.lastName);
  if (first === null || last === null) return null;
  return { first_name: first, last_name: last };
}

const NAME_ERROR = "Enter your first and last name.";

/**
 * The age gate's server half (`age.ts` holds the rule). The client step stops
 * a blocked band before any action runs; this is the rule, because an action
 * is a raw RPC whatever the screen did. Returns the `YYYY-MM-DD` to write to
 * `users.dob`, or the refusal to show.
 */
function parseDob(
  input: { dob?: unknown },
  viaTeamLink: boolean,
): { ok: true; dob: string } | { ok: false; error: string } {
  const dob = input?.dob;
  const band = ageBand(dob);
  if (band === null || typeof dob !== "string") {
    return { ok: false, error: DOB_ERROR };
  }
  if (!ageAllows(band, viaTeamLink)) {
    return {
      ok: false,
      error: AGE_REFUSAL[band === "child" ? "child" : "teen"],
    };
  }
  return { ok: true, dob };
}
const SAVE_ERROR = "We couldn't save that. Try again.";

/**
 * The player's intake answers from screens 1.5 and 1.7, re-typed for the write.
 *
 * Every answer is optional — Skip sends null, and the coach exit sends
 * nothing — so a missing or null field is null. Anything else must be one of
 * the allow-listed values in `answers.ts` (the same vocabulary the live check
 * constraints enforce); an unknown string is refused with a sentence, not
 * coerced to null, because a raw-RPC caller sending garbage should learn it
 * wasn't saved. The detail only means something beside "Somewhere else": it
 * is trimmed, forced to null for every other source, and a blank becomes null
 * so a `""` never lands in the column.
 */
function parseIntake(input: {
  recordingSource?: unknown;
  acquisitionSource?: unknown;
  acquisitionSourceDetail?: unknown;
}):
  | {
      ok: true;
      recording_source: RecordingSource | null;
      acquisition_source: AcquisitionSource | null;
      acquisition_source_detail: string | null;
    }
  | { ok: false; error: string } {
  const recording = input?.recordingSource ?? null;
  const acquisition = input?.acquisitionSource ?? null;
  const rawDetail = input?.acquisitionSourceDetail ?? null;

  if (recording !== null && !isRecordingSource(recording)) {
    return { ok: false, error: "Pick how you record your matches." };
  }
  if (acquisition !== null && !isAcquisitionSource(acquisition)) {
    return { ok: false, error: "Pick where you heard about Advantage." };
  }
  if (rawDetail !== null && typeof rawDetail !== "string") {
    return { ok: false, error: "Tell us where, or pick another answer." };
  }

  const trimmed =
    acquisition === "other" && rawDetail !== null ? rawDetail.trim() : "";
  if (trimmed.length > ACQUISITION_DETAIL_MAX) {
    return {
      ok: false,
      error: `Keep "Where?" to ${ACQUISITION_DETAIL_MAX} characters.`,
    };
  }

  return {
    ok: true,
    recording_source: recording,
    acquisition_source: acquisition,
    acquisition_source_detail: trimmed === "" ? null : trimmed,
  };
}

/**
 * Persist the name, the persona and the player's intake answers (1.5, 1.7),
 * stamp `onboarded_at`, and leave for the destination.
 *
 * The intake answers are write-once from here — nothing else edits them —
 * and ride the same update as the stamp, so they are saved exactly when
 * onboarding completes and never on a half-finished run. The coach exit sends
 * none of them and writes nulls, which is what those columns already hold.
 *
 * Every path stamps — including `college`, which continues into the claim
 * flow: the questions are answered, and leaving the stamp for the claim to set
 * would bounce the player back into onboarding the first time they open the
 * dashboard from it. Own-row RLS (`auth.uid() = id`) authorizes the write; the
 * `.select("id")` confirms a row actually changed, because an update that
 * matched nothing would otherwise loop this person through the gate forever
 * while claiming success.
 */
export async function finishOnboarding(input: {
  choice: OnboardingChoice;
  firstName: string;
  lastName: string;
  dob: string;
  recordingSource?: RecordingSource | null;
  acquisitionSource?: AcquisitionSource | null;
  acquisitionSourceDetail?: string | null;
}): Promise<{ ok: false; error: string }> {
  // A Server Action is callable as a raw RPC no matter what the TS signature
  // says, so `choice` can arrive as any value — including `"__proto__"`,
  // `"constructor"` or `"toString"`, which a plain index lookup resolves
  // truthily through the prototype chain and would stamp `onboarded_at`
  // without an answer ever being given. Only an own, allowlisted key of
  // RESOLUTION names a resolution.
  const choice = input?.choice;
  if (
    typeof choice !== "string" ||
    !Object.prototype.hasOwnProperty.call(RESOLUTION, choice)
  ) {
    return { ok: false, error: "Pick an option to continue." };
  }
  const resolution = RESOLUTION[choice];

  const name = parseNamePair(input);
  if (name === null) {
    return { ok: false, error: NAME_ERROR };
  }

  const age = parseDob(input, false);
  if (!age.ok) {
    return age;
  }

  const intake = parseIntake(input);
  if (!intake.ok) {
    return intake;
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // An affiliate link's referral is saved before the stamp: it is only ever
  // written to an account that has not finished onboarding.
  const referralHref = await referralPlanHref(user);

  const { data, error } = await supabase
    .from("users")
    .update({
      ...name,
      dob: age.dob,
      role: resolution.role,
      recording_source: intake.recording_source,
      acquisition_source: intake.acquisition_source,
      acquisition_source_detail: intake.acquisition_source_detail,
      onboarded_at: new Date().toISOString(),
    })
    .eq("id", user.id)
    .select("id");

  if (error || !data?.length) {
    if (error) {
      console.error("[onboarding] could not save", { message: error.message });
    }
    return { ok: false, error: SAVE_ERROR };
  }

  // The dashboard layout read the null stamp when it bounced them here.
  revalidatePath("/dashboard", "layout");
  // The validated answer just written to `users.recording_source`, never the
  // raw input — a solo player lands in the wizard or the sample tour by it.
  // A plan picked on the landing site before signing up lands on Settings ›
  // Plan, where checkout opens on it, instead of the persona's own start.
  // A coach or creator's link does the same, on Player, monthly.
  await clearReferral();
  redirect(
    (await takePlanIntentHref()) ??
      referralHref ??
      resolveDestination(choice, intake.recording_source),
  );
}

/**
 * The guardian step's submit — screen 3.1, "Who's playing?".
 *
 * This is the ONLY resolution for the junior persona, and the split with
 * `finishOnboarding` is deliberate: picking "I manage a junior's account" on
 * the persona step writes nothing, so a guardian who bails on the consent
 * screen stays un-onboarded and is bounced back into the flow next visit. The
 * guardian's own name (from 1.2), consent, the player's details, the role and
 * `onboarded_at` land together, here, or not at all.
 *
 * Trust boundaries, in order:
 *  - the payload is raw-RPC reachable, so every field is re-typed before use —
 *    the TS signature promises nothing (same reasoning as the
 *    `hasOwnProperty` guard above);
 *  - the disabled Continue button is UX; the `consent === true` check is the
 *    rule. No consent flag, no write — a `guardian_consent_at` must never
 *    exist for a guardian who didn't tick the box;
 *  - the consent timestamp is the server's clock, never a client value;
 *  - the write is the caller's own row (`.eq("id", user.id)` from the
 *    cookie-verified session), authorized by the same own-row RLS every
 *    onboarding write uses. `plan` is untouched, and `role` gets only the
 *    persona vocabulary onboarding already assigns.
 *
 * `role` is always `parent`: only a parent or legal guardian manages a junior's
 * account (Guardian Terms 1.1). Academy staff coach the player through a team
 * workspace instead, and never hold this persona.
 */
export async function finishGuardianOnboarding(input: {
  firstName: string;
  lastName: string;
  /** The guardian's own date of birth: only an adult manages a junior. */
  dob: string;
  playerName: string;
  classYear: string;
  consent: boolean;
}): Promise<{ ok: false; error: string }> {
  const consent = input != null && input.consent === true;
  const playerName =
    input != null && typeof input.playerName === "string"
      ? input.playerName.trim()
      : "";
  const classYear =
    input != null && typeof input.classYear === "string" ? input.classYear : "";

  if (!consent) {
    return { ok: false, error: "Tick the consent box to continue." };
  }
  const name = parseNamePair(input);
  if (name === null) {
    return { ok: false, error: NAME_ERROR };
  }
  const age = parseDob(input, false);
  if (!age.ok) {
    return age;
  }
  if (!playerName || playerName.length > GUARDIAN_PLAYER_NAME_MAX) {
    return { ok: false, error: "Enter the player's name." };
  }
  if (!isGuardianClassYear(classYear)) {
    return { ok: false, error: "Pick a graduating class." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const referralHref = await referralPlanHref(user);

  // One timestamp for both columns: consent is what completes this
  // onboarding, so the two facts should never disagree about when.
  const now = new Date().toISOString();

  const { data, error } = await supabase
    .from("users")
    .update({
      ...name,
      dob: age.dob,
      role: "parent",
      junior_player_name: playerName,
      junior_class_year: classYear,
      guardian_consent_at: now,
      onboarded_at: now,
    })
    .eq("id", user.id)
    .select("id");

  if (error || !data?.length) {
    if (error) {
      console.error("[onboarding] could not save guardian step", {
        message: error.message,
      });
    }
    return { ok: false, error: SAVE_ERROR };
  }

  // The consent box names the Guardian Terms, so ticking it is agreeing to
  // the current version — recorded beside `guardian_consent_at`. Not fatal:
  // the consent column is written, and a missing row only means the terms
  // screen asks once more before the dashboard opens.
  await insertLegalAcceptances(supabase, user.id, ["guardian"]);

  revalidatePath("/dashboard", "layout");
  await clearReferral();
  redirect((await takePlanIntentHref()) ?? referralHref ?? "/dashboard");
}

/**
 * The name step on its own, for someone about to join a program by link.
 *
 * `/join/<token>` sends a signed-in account with no name here before it shows
 * a Join button, because joining marks the account onboarded and this flow
 * would never run for them again. So this writes the two name columns and
 * the date of birth, and NOTHING else — no persona, no intake answers, and above all no
 * `onboarded_at`: if they come back and decline the join, the ordinary
 * onboarding is still theirs to answer.
 *
 * `next` comes from the query string, so it is clamped and then required to be
 * a join link. This action is not a general "save a name and go anywhere".
 *
 * The date of birth rides along: this is the one path a 13–17-year-old may
 * finish (`age.ts`), so it is the one action that lets `teen` through.
 */
export async function saveNameThenJoin(input: {
  firstName: string;
  lastName: string;
  dob: string;
  next: string;
}): Promise<{ ok: false; error: string }> {
  const name = parseNamePair(input);
  if (name === null) {
    return { ok: false, error: NAME_ERROR };
  }
  // The one path open to 13–17: joining a team through its own link.
  const age = parseDob(input, true);
  if (!age.ok) {
    return age;
  }

  const next = safeNext(typeof input?.next === "string" ? input.next : null);
  if (joinTokenFromPath(next) === null) {
    return { ok: false, error: SAVE_ERROR };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data, error } = await supabase
    .from("users")
    .update({ ...name, dob: age.dob })
    .eq("id", user.id)
    .select("id");

  if (error || !data?.length) {
    if (error) {
      console.error("[onboarding] could not save the name", {
        message: error.message,
      });
    }
    return { ok: false, error: SAVE_ERROR };
  }

  redirect(next);
}
