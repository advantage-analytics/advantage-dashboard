"use client";

import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type PointerEvent,
} from "react";
import posthog from "posthog-js";
import {
  ArrowLeft,
  FileSpreadsheet,
  Shield,
  Smartphone,
  User,
  Users,
  Video,
} from "lucide-react";
import AuthCheckbox from "@/components/auth/auth-checkbox";
import {
  CLAIM_BUTTON,
  CLAIM_FIELD,
  CLAIM_LABEL,
  CLAIM_LINK,
  CLAIM_MICRO,
  ClaimActions,
  ClaimHeading,
  ClaimSelect,
  ICON_BUTTON,
  RadioDot,
  TermMark,
} from "@/components/claim/claim-shell";
import {
  PERSON_NAME_MAX,
  titleCaseTypedName,
} from "@/lib/data/person-name-case";
import { GUARDIAN_TERMS_URL } from "@/lib/constants";
import { DateField } from "@/components/ui/date-field";
import { createClient } from "@/lib/supabase/client";
import { isPostHogConfigured } from "@/lib/posthog-client";
import { track } from "@/lib/analytics";
import { cn } from "@/lib/utils";
import {
  finishGuardianOnboarding,
  finishOnboarding,
  saveNameThenJoin,
} from "./actions";
import {
  ACQUISITION_DETAIL_MAX,
  ACQUISITION_SOURCES,
  RECORDING_SOURCES,
  type AcquisitionSource,
  type OnboardingChoice,
  type RecordingSource,
} from "./answers";
import { guardianClassYears } from "./guardian-options";
import {
  AGE_REFUSAL,
  AGE_REFUSAL_TITLE,
  DOB_ERROR,
  DOB_MIN,
  ageAllows,
  ageBand,
  isAgeRefusal,
  todayUtc,
} from "./age";
import {
  previousStep,
  stepLabel,
  stepRefusalReason,
  stepViewedProps,
  type OnboardingRefusalReason,
  type Step,
} from "./steps";
import { pressIsInside } from "@/components/dashboard/matches/new-match-wizard/wizard-view";

/**
 * The first run — Onboarding & Team Setup screens 1.2 through 1.5 and 1.7,
 * plus the guardian branch's 3.1 (1.6, level and UTR, is held until something
 * reads it, which is why the player's steps count to five). Full-screen panes with no dashboard chrome and,
 * unlike the claim flow's shell, no escape chrome either: there is no
 * account-intact "leave setup" here, because the account is already made and
 * these answers are the setup. The soft exits the design gives are the Skips
 * on 1.4, 1.5 and 1.7 — each stores null for its own question and nothing
 * else; the guardian step has none, because consent is the one answer that
 * can't be deferred.
 *
 * Every step after the first also has a Back — the top-left arrow, and the
 * browser's own Back does the same thing (each forward turn pushes a history
 * entry) — because the step lives in component state rather than the URL.
 * Back only turns the page (`previousStep` in `steps.ts`) and clears the
 * error line — every answer already given survives, so the step it returns to
 * re-renders with its choice still selected — and it never writes.
 *
 * Step 1 (1.2) asks what to call the person, and their date of birth — the
 * age gate (`age.ts`). It sits on the one screen every path shares, the join
 * link's included. Under 13 stops here, and so does 13–17 anywhere but a join
 * link: the step turns into a refusal with Sign out as its only action. The
 * date rides along like the name and is written by whichever action finishes.
 *
 * The name step asks what to call the person. Both fields start empty even when
 * Google or Apple handed us a display name — the OAuth profile is often a
 * legal name, an initial or a school-issued string, and this name goes on
 * invites, the roster and every report a coach reads. Title case is applied on
 * blur by `titleCaseTypedName` and never enforced. Nothing is written here:
 * the name rides along in state and lands with whichever resolution finishes
 * the flow, so a bail after this step leaves the row exactly as it was.
 *
 * Step 2 (1.3) reuses the claim flow's persona cards verbatim — one question
 * vocabulary product-wide (`claim/role-choice.tsx` carries the same copy).
 * The difference is what happens after: here the answer persists to
 * `users.role` and stamps `onboarded_at`, where /claim's copy only routes.
 * A coach finishes right here; a player turns the page to 1.4.
 *
 * Steps 3, 5 and 6 (1.4, 1.5, 1.7) are the player's run. None of them writes
 * on its own: the college answer, the recording source and the acquisition
 * source ride along in state and land in one `finishOnboarding` call from
 * 1.7, together with the name and the stamp — so a player who bails anywhere
 * before that is still gated into onboarding next visit.
 *
 * The junior persona is the exception to "the answer persists": picking it
 * writes nothing and only turns the page to 3.1. Everything — the name, role,
 * the player's details, consent, the stamp — lands together on the guardian
 * screen's Continue, so bailing there leaves the account un-onboarded and the
 * gate intact. See `finishGuardianOnboarding` in `actions.ts`.
 */

type Persona = "play" | "coach" | "junior";
type CollegeAnswer = "yes" | "no" | "not_yet";

const PERSONAS: {
  id: Persona;
  icon: typeof User;
  label: string;
  sub: string;
}[] = [
  {
    id: "play",
    icon: User,
    label: "I play",
    sub: "My own matches, my own numbers.",
  },
  {
    id: "coach",
    icon: Users,
    label: "I coach",
    sub: "A roster of players, one shared allowance.",
  },
  {
    id: "junior",
    icon: Shield,
    label: "I manage a junior's account",
    sub: "Parent or legal guardian.",
  },
];

/** Screen 1.4's three answers, verbatim. */
const COLLEGE_OPTIONS: { id: CollegeAnswer; label: string; sub: string }[] = [
  {
    id: "yes",
    label: "Yes — I'm on a college roster",
    sub: "We'll help you find your program and ask your coach for access.",
  },
  {
    id: "no",
    label: "No — I play club, tournaments or juniors",
    sub: "Your own account, your own allowance.",
  },
  {
    id: "not_yet",
    label: "Not yet — I'm being recruited",
    sub: "Start on your own account; add a college team whenever you commit.",
  },
];

/**
 * Screen 1.5's card icons, keyed by answer. Copy comes from `RECORDING_SOURCES`
 * in `answers.ts` — the one vocabulary the server's allow-list checks against —
 * so only the glyph is decided here.
 */
const RECORDING_ICONS: Record<RecordingSource, typeof User> = {
  "swing-vision": FileSpreadsheet,
  video: Video,
  none: Smartphone,
};

/**
 * Screen 3.1's three under-18 acknowledgment rows, verbatim. Everything the
 * linked guardian terms formalize is stated here, so the checkbox below them
 * is informed consent even if no one clicks the link — which is why these are
 * rows on the screen and not a wall of terms behind it.
 */
const GUARDIAN_ACKNOWLEDGMENTS: readonly string[] = [
  "You're their parent or legal guardian, and you consent to Advantage analyzing match video of them.",
  "You'll manage what's uploaded and who it's shared with. When they're ready, or turn 18, contact us and we'll hand the account over with you.",
  "Our video analysis provider uses match video, including video of minors, to improve its analysis models. It is never used to identify a player, and never shown outside the people you share it with.",
];

/**
 * One card in the icon-card radiogroup shared by 1.3 (persona) and 1.5
 * (recording source) — same markup, different options and selection state.
 * Extracted once 1.5 needed a second copy of it.
 */
function IconCardOption<T extends string>({
  value,
  icon: Icon,
  label,
  sub,
  selected,
  onSelect,
}: {
  value: T;
  icon: typeof User;
  label: string;
  sub: string;
  selected: boolean;
  onSelect: (value: T) => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={() => onSelect(value)}
      className={cn(
        "flex cursor-pointer flex-col gap-2 rounded-[var(--radius-element)] border p-5 text-left transition-colors duration-[var(--duration-fast)]",
        "focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
        selected
          ? "border-[var(--blue)] bg-[var(--blue-soft)]"
          : "border-[var(--border-field)] bg-[var(--surface-card)] hover:bg-[var(--surface-subtle)]",
      )}
    >
      <Icon
        className={cn(
          "size-5",
          selected ? "text-[var(--blue)]" : "text-[var(--ink-600)]",
        )}
        strokeWidth={1.5}
        aria-hidden="true"
      />
      <span className="text-[14px] text-[var(--ink-900)]">{label}</span>
      <span className="text-body-sm">{sub}</span>
    </button>
  );
}

/**
 * The name step alone, for an account about to join a program by link.
 *
 * `next` is the join link to return to and `programName` whose it is. The two
 * names prefill the fields when the coach already has this person on the
 * roster under their address: the one case where the fields do not open
 * empty, because the name was typed by someone who knows them rather than
 * read off an OAuth profile. The person can correct it, and the correction
 * goes to their own profile, never to the coach's roster row.
 */
export interface JoinNameStep {
  next: string;
  programName: string;
  firstName: string;
  lastName: string;
}

export function OnboardingFlow({ join }: { join?: JoinNameStep }) {
  const [step, setStep] = useState<Step>(1);
  const [firstName, setFirstName] = useState(join?.firstName ?? "");
  const [lastName, setLastName] = useState(join?.lastName ?? "");
  const [dob, setDob] = useState("");
  const [dobIncomplete, setDobIncomplete] = useState(false);
  const [ageBlock, setAgeBlock] = useState<"child" | "teen" | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [persona, setPersona] = useState<Persona | null>(null);
  const [college, setCollege] = useState<CollegeAnswer | null>(null);
  const [playerName, setPlayerName] = useState("");
  const [classYear, setClassYear] = useState("");
  const [consent, setConsent] = useState(false);
  const [recordingSource, setRecordingSource] =
    useState<RecordingSource | null>(null);
  const [acquisitionSource, setAcquisitionSource] =
    useState<AcquisitionSource | null>(null);
  const [acquisitionDetail, setAcquisitionDetail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // The step lives in component state, so the browser's own Back would leave
  // the page from step 2. Each forward turn pushes a history entry carrying
  // its step, and `popstate` turns the page back — the browser button and the
  // arrow are then the same thing.
  const pushed = useRef(0);
  const reached = useRef<Step>(1);

  // One `onboarding_step_viewed` per page turn, forward or back, and step 1
  // on mount: the last one is where a visit stopped. The persona is read
  // through a ref so picking a card on step 2 is not a page turn.
  const personaRef = useRef(persona);
  useEffect(() => {
    personaRef.current = persona;
  }, [persona]);
  useEffect(() => {
    track("onboarding_step_viewed", stepViewedProps(step, personaRef.current));
  }, [step]);

  // An action answered with an error line instead of redirecting. The event
  // carries the step and persona only, never the sentence; the age gate's
  // refusal is not sent at all, since it would mark the account as a minor's.
  const failSubmit = (message: string) => {
    setError(message);
    if (!isAgeRefusal(message)) {
      track("onboarding_submit_failed", { step, persona });
    }
  };

  // A Continue that refused a press. The slug names the check, never the
  // answer behind it; the age gate is not sent (see `failSubmit`).
  const refuse = (reason: OnboardingRefusalReason) =>
    track("onboarding_step_refused", { step, persona, reason });

  // A sleeping Continue has no pointer events of its own (`advButton()`), so
  // a press on it lands on the column behind it and is heard here — the same
  // way as the upload wizard's `upload_continue_blocked`. Analytics only.
  const hearRefusedPress = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const button = e.currentTarget.querySelector<HTMLButtonElement>(
      "[data-onboarding-continue]",
    );
    if (
      !button?.disabled ||
      !pressIsInside(button.getBoundingClientRect(), e.clientX, e.clientY)
    )
      return;
    const reason = stepRefusalReason(step, {
      firstName: firstName.trim().length > 0,
      lastName: lastName.trim().length > 0,
      dob: dob !== "",
      dobIncomplete,
      persona: persona !== null,
      college: college !== null,
      recordingSource: recordingSource !== null,
      acquisitionSource: acquisitionSource !== null,
      playerName: playerName.trim().length > 0,
      classYear: classYear !== "",
      consent,
    });
    if (reason) refuse(reason);
  };

  useEffect(() => {
    window.history.replaceState(
      { ...window.history.state, onbStep: 1, onbIdx: 0 },
      "",
    );
    const onPop = (event: PopStateEvent) => {
      const target = event.state?.onbStep as Step | undefined;
      const idx = event.state?.onbIdx as number | undefined;
      // Entries beyond what this load reached (a reload keeps the old forward
      // entries, but not the answers behind them) are not ours to show.
      if (!target || idx === undefined || target > reached.current) return;
      // The entry's own position, so Forward and Back both stay in step.
      pushed.current = idx;
      setError(null);
      setStep(target);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const turnTo = (next: Step) => {
    pushed.current += 1;
    reached.current = next;
    window.history.pushState({ onbStep: next, onbIdx: pushed.current }, "");
    setStep(next);
  };

  const submit = (choice: OnboardingChoice) => {
    setError(null);
    startTransition(async () => {
      // Success redirects on the server; reaching the line below means the
      // write failed and there is a sentence to show.
      const result = await finishOnboarding({
        choice,
        firstName,
        lastName,
        dob,
      });
      if (result && !result.ok) failSubmit(result.error);
    });
  };

  // Both name halves non-blank and a complete date of birth. The server
  // refuses anything less anyway (`parseTypedName`, `parseDob`); this keeps
  // the button honest about what a tap will do.
  const stepOneReady =
    firstName.trim().length > 0 &&
    lastName.trim().length > 0 &&
    dob !== "" &&
    !dobIncomplete;

  const continueFromName = () => {
    if (!stepOneReady) return;
    setError(null);
    // The gate's client half: a blocked band never reaches an action. The
    // actions apply the same rule again (`parseDob`), since they are RPCs.
    const band = ageBand(dob, todayUtc());
    if (band === null) {
      setError(DOB_ERROR);
      refuse("dob_invalid");
      return;
    }
    if (!ageAllows(band, join !== undefined)) {
      setAgeBlock(band === "child" ? "child" : "teen");
      return;
    }
    if (join) {
      // The whole flow, for a joiner: save the name and go back to the link.
      // Every later step is a question the join already answers.
      startTransition(async () => {
        const result = await saveNameThenJoin({
          firstName,
          lastName,
          dob,
          next: join.next,
        });
        if (result && !result.ok) failSubmit(result.error);
      });
      return;
    }
    turnTo(2);
  };

  // The age gate's only exit. This device only, as `SwitchAccountButton`.
  const signOut = async () => {
    setSigningOut(true);
    await createClient().auth.signOut({ scope: "local" });
    window.location.assign("/login");
  };

  // Page-turn only: no answer is cleared and nothing is written, so this can
  // never reach `finishOnboarding` or `finishGuardianOnboarding`.
  const goBack = () => {
    const previous = previousStep(step);
    if (previous === null) return;
    setError(null);
    if (pushed.current > 0) {
      window.history.back();
      return;
    }
    setStep(previous);
  };

  /**
   * The top-left arrow every step after the first carries — the same icon
   * button the claim flow's pages wear, so Back looks and sits the same on
   * both. It is the browser's Back too: see the history effect above.
   */
  const backButton = (
    <button
      type="button"
      aria-label="Back"
      disabled={isPending}
      onClick={goBack}
      className={ICON_BUTTON}
    >
      <ArrowLeft className="size-[15px]" strokeWidth={1.5} aria-hidden="true" />
    </button>
  );

  const continueFromPersona = () => {
    if (!persona) return;
    setError(null);
    // Both branches only turn a page: "play" to the college question, "junior"
    // to the guardian step. Nothing is written until the branch's own submit,
    // so a guardian who bails on 3.1 is still gated into onboarding next time.
    if (persona === "play") {
      turnTo(3);
      return;
    }
    if (persona === "junior") {
      turnTo(4);
      return;
    }
    submit("coach");
  };

  // 1.4 no longer finishes: both exits turn the page to 1.5, and the college
  // answer is read when 1.7 submits. Skip clears it, so an answer tapped and
  // then skipped is not stored. Same shape as `continueFromRecording` below:
  // Continue passes the chosen answer, Skip passes null.
  const advanceFromCollege = (answer: CollegeAnswer | null) => {
    setCollege(answer);
    setError(null);
    turnTo(5);
  };

  const continueFromRecording = (source: RecordingSource | null) => {
    setRecordingSource(source);
    setError(null);
    turnTo(6);
  };

  /**
   * The player's finish, from 1.7 — Continue with the answers on screen, Skip
   * with all three acquisition/recording answers null. (Skip on 1.7 nulls 1.5
   * too: the design's Skip is "stop asking me", and the server treats every
   * answer as optional.)
   *
   * PostHog runs before the action, not after: a successful action redirects
   * on the server and nothing after the await is guaranteed to run. Enum
   * values only — the free-text "Where?" detail is never sent, and neither is
   * any name or email.
   */
  const finishPlayer = (answers: {
    recordingSource: RecordingSource | null;
    acquisitionSource: AcquisitionSource | null;
    acquisitionSourceDetail: string | null;
  }) => {
    setError(null);
    if (isPostHogConfigured) {
      posthog.setPersonProperties({
        recording_source: answers.recordingSource,
        acquisition_source: answers.acquisitionSource,
      });
      posthog.capture("onboarding_completed", {
        persona,
        college,
        recording_source: answers.recordingSource,
        acquisition_source: answers.acquisitionSource,
      });
    }
    const choice: OnboardingChoice = college === "yes" ? "college" : "solo";
    startTransition(async () => {
      const result = await finishOnboarding({
        choice,
        firstName,
        lastName,
        dob,
        ...answers,
      });
      if (result && !result.ok) failSubmit(result.error);
    });
  };

  const finishFromHeardAbout = () => {
    if (!acquisitionSource) return;
    finishPlayer({
      recordingSource,
      acquisitionSource,
      acquisitionSourceDetail:
        acquisitionSource === "other" ? acquisitionDetail : null,
    });
  };

  const skipHeardAbout = () => {
    finishPlayer({
      recordingSource: null,
      acquisitionSource: null,
      acquisitionSourceDetail: null,
    });
  };

  // The checkbox gates Continue, and so do the two fields the row above it
  // names — the server refuses all three anyway; this just keeps the button
  // honest about what a tap will do.
  const guardianReady =
    playerName.trim().length > 0 && classYear !== "" && consent;

  const submitGuardian = () => {
    if (!guardianReady) return;
    setError(null);
    // Before the action, as on the player's finish: success redirects on the
    // server. The persona only — never the player's name, class year or the
    // consent box.
    track("onboarding_completed", { path: "guardian", persona: "junior" });
    startTransition(async () => {
      const result = await finishGuardianOnboarding({
        firstName,
        lastName,
        dob,
        playerName,
        classYear,
        consent,
      });
      if (result && !result.ok) failSubmit(result.error);
    });
  };

  // 3.1's consent sentence names the player ("I'm Sofia's parent or legal
  // guardian…"), so the label follows the name field as it's typed.
  const playerFirstName = playerName.trim().split(/\s+/)[0] ?? "";
  const playerPossessive = playerFirstName
    ? `${playerFirstName}'s`
    : "the player's";

  return (
    <div className="relative flex min-h-dvh items-center bg-[var(--surface-card)] px-6 py-24 sm:px-10">
      {step !== 1 ? (
        <div className="absolute top-0 left-0 z-10 p-5">{backButton}</div>
      ) : null}
      <div
        className="mx-auto w-full"
        onPointerUp={hearRefusedPress}
        // The name step shares the persona step's 840 frame rather than the
        // design's 560: two fields side by side at 560 read as a sliver, and
        // one width across the first two screens keeps the eyebrow, title and
        // Continue from shifting between them. 1.5 takes the same 840 because
        // it is the same three-card row as 1.3.
        style={{
          maxWidth:
            step === 1 || step === 2 || step === 5
              ? 840
              : step === 4
                ? 584
                : 560,
        }}
      >
        <div
          className="flex min-w-0 flex-col"
          style={{ gap: step === 4 ? 20 : 28 }}
        >
          {step === 1 && ageBlock ? (
            // The age gate's refusal (`age.ts`). Nothing was written, and
            // there is no Back: the honest way out is signing out, and a
            // parent or guardian starts their own account.
            <>
              <ClaimHeading
                gap={8}
                step={
                  join ? `Joining ${join.programName}` : stepLabel(1, persona)
                }
                title={AGE_REFUSAL_TITLE[ageBlock]}
                body={AGE_REFUSAL[ageBlock]}
                bodyMax="56ch"
              />
              <ClaimActions gap={16}>
                <button
                  type="button"
                  disabled={signingOut}
                  onClick={() => void signOut()}
                  className={CLAIM_BUTTON}
                >
                  Sign out
                </button>
              </ClaimActions>
            </>
          ) : step === 1 ? (
            // A form, so Enter from either field continues — the one step in
            // the flow that is typed rather than tapped. `contents` keeps the
            // parent's column gap running through it.
            <form
              className="contents"
              onSubmit={(event) => {
                event.preventDefault();
                continueFromName();
              }}
            >
              <ClaimHeading
                gap={8}
                step={
                  join ? `Joining ${join.programName}` : stepLabel(1, persona)
                }
                title="What should we call you?"
                body="Coaches and teammates see this name on every match you send. Type it the way you want it read."
                bodyMax="52ch"
              />
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="onboarding-first-name"
                    className={CLAIM_LABEL}
                  >
                    First name
                  </label>
                  <input
                    id="onboarding-first-name"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    onBlur={() =>
                      setFirstName((value) => titleCaseTypedName(value))
                    }
                    // On, unlike the guardian's player field: the browser's
                    // saved identity IS this person, and a suggestion they
                    // can edit is not the OAuth string the design keeps out.
                    autoComplete="given-name"
                    autoFocus
                    maxLength={PERSON_NAME_MAX}
                    className={CLAIM_FIELD}
                  />
                </div>
                <div>
                  <label htmlFor="onboarding-last-name" className={CLAIM_LABEL}>
                    Last name
                  </label>
                  <input
                    id="onboarding-last-name"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    onBlur={() =>
                      setLastName((value) => titleCaseTypedName(value))
                    }
                    autoComplete="family-name"
                    maxLength={PERSON_NAME_MAX}
                    className={CLAIM_FIELD}
                  />
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  {/* Not a <label> around the field: `DateField`'s segments are
                      not labelable, and a wrapper would send every click to its
                      calendar button. It names itself with `label`. */}
                  <span className={CLAIM_LABEL} aria-hidden="true">
                    Date of birth
                  </span>
                  <DateField
                    label="Date of birth"
                    variant="form"
                    value={dob}
                    onChange={setDob}
                    onIncompleteChange={setDobIncomplete}
                    min={DOB_MIN}
                    max={todayUtc()}
                    yearSelect
                    required
                    className="w-full"
                  />
                </div>
              </div>
              <ClaimActions gap={16}>
                <button
                  type="submit"
                  disabled={!stepOneReady || (join !== undefined && isPending)}
                  data-onboarding-continue
                  className={CLAIM_BUTTON}
                >
                  {join && isPending ? "Saving…" : "Continue"}
                </button>
                <span className={CLAIM_MICRO}>
                  Capitalized as you leave the field — &quot;marcus reid&quot;
                  becomes &quot;Marcus Reid&quot;.
                </span>
              </ClaimActions>
            </form>
          ) : step === 2 ? (
            <>
              <ClaimHeading
                gap={8}
                step={stepLabel(2, persona)}
                title="How do you use Advantage?"
                body="This sets what your dashboard opens on. You can change it in settings."
                bodyMax="60ch"
              />
              <div
                role="radiogroup"
                aria-label="How do you use Advantage?"
                className="grid gap-3 sm:grid-cols-3"
              >
                {PERSONAS.map((option) => (
                  <IconCardOption
                    key={option.id}
                    value={option.id}
                    icon={option.icon}
                    label={option.label}
                    sub={option.sub}
                    selected={persona === option.id}
                    onSelect={setPersona}
                  />
                ))}
              </div>
              <ClaimActions gap={16}>
                <button
                  type="button"
                  disabled={!persona || isPending}
                  data-onboarding-continue
                  onClick={continueFromPersona}
                  className={CLAIM_BUTTON}
                >
                  Continue
                </button>
                <span className={CLAIM_MICRO}>
                  Coaches and guardians take a different next step.
                </span>
              </ClaimActions>
            </>
          ) : step === 3 ? (
            <>
              <ClaimHeading
                gap={8}
                step={stepLabel(3, persona)}
                title="Do you play for a college program?"
                body="This decides where your first matches go — and whether your coach is part of it."
                bodyMax="52ch"
              />
              <div
                role="radiogroup"
                aria-label="Do you play for a college program?"
                className="flex flex-col gap-2"
              >
                {COLLEGE_OPTIONS.map((option) => {
                  const selected = college === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setCollege(option.id)}
                      className={cn(
                        "flex cursor-pointer items-start gap-2.5 rounded-[var(--radius-element)] border px-5 py-4 text-left transition-colors duration-[var(--duration-fast)]",
                        "focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
                        selected
                          ? "border-[var(--blue)] bg-[var(--blue-tint-08)]"
                          : "border-[var(--border-field)] bg-[var(--surface-card)] hover:bg-[var(--surface-subtle)]",
                      )}
                    >
                      {/* `leading-5` is load-bearing: Tailwind v4's
                          `text-[14px]` sets no line-height, and the dot's
                          `align` is that line box centred on the 14px mark —
                          (20 − 14) / 2. Change one and the other follows. */}
                      <RadioDot selected={selected} align="mt-[3px]" />
                      <span className="flex min-w-0 flex-col gap-1">
                        <span className="text-[14px] leading-5 text-[var(--ink-900)]">
                          {option.label}
                        </span>
                        <span className="text-body-sm">{option.sub}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <ClaimActions gap={16}>
                <button
                  type="button"
                  disabled={!college || isPending}
                  data-onboarding-continue
                  onClick={() => advanceFromCollege(college)}
                  className={CLAIM_BUTTON}
                >
                  Continue
                </button>
                {/* Skip moves on as an individual player — the persona from
                    the step before still counts, only this question goes
                    unanswered (`college` stays null, which resolves to
                    `solo` when 1.7 submits). */}
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => advanceFromCollege(null)}
                  className={CLAIM_LINK}
                >
                  Skip
                </button>
              </ClaimActions>
            </>
          ) : step === 5 ? (
            <>
              {/* Screen 1.5 — how the player records. The step-2 persona
                  cards, re-used: the answer preselects the upload wizard's
                  source, it doesn't lock one out. */}
              <ClaimHeading
                gap={8}
                step={stepLabel(5, persona)}
                title="How do you record your matches?"
                body="Your first upload is set up for this. You can use either later."
                bodyMax="60ch"
              />
              <div
                role="radiogroup"
                aria-label="How do you record your matches?"
                className="grid gap-3 sm:grid-cols-3"
              >
                {RECORDING_SOURCES.map((option) => (
                  <IconCardOption
                    key={option.value}
                    value={option.value}
                    icon={RECORDING_ICONS[option.value]}
                    label={option.label}
                    sub={option.sub}
                    selected={recordingSource === option.value}
                    onSelect={setRecordingSource}
                  />
                ))}
              </div>
              <ClaimActions gap={16}>
                <button
                  type="button"
                  disabled={!recordingSource || isPending}
                  data-onboarding-continue
                  onClick={() => continueFromRecording(recordingSource)}
                  className={CLAIM_BUTTON}
                >
                  Continue
                </button>
                {/* Skip stores null — the wizard then opens with no source
                    preselected, exactly as it does today. */}
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => continueFromRecording(null)}
                  className={CLAIM_LINK}
                >
                  Skip
                </button>
              </ClaimActions>
            </>
          ) : step === 6 ? (
            <>
              {/* Screen 1.7 — where the player heard about Advantage, and the
                  step that finishes the player's run. The 1.4 radio rows in
                  two columns; "Somewhere else" spans both and opens a short
                  free-text "Where?" under it, which is stored on the user row
                  only and never sent to analytics. */}
              <ClaimHeading
                gap={8}
                step={stepLabel(6, persona)}
                title="How did you hear about Advantage?"
              />
              <div className="flex flex-col gap-4">
                <div
                  role="radiogroup"
                  aria-label="How did you hear about Advantage?"
                  className="grid gap-2 sm:grid-cols-2"
                >
                  {ACQUISITION_SOURCES.map((option) => {
                    const selected = acquisitionSource === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setAcquisitionSource(option.value)}
                        className={cn(
                          "flex cursor-pointer items-start gap-2.5 rounded-[var(--radius-element)] border px-5 py-4 text-left transition-colors duration-[var(--duration-fast)]",
                          "focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
                          option.value === "other" && "sm:col-span-2",
                          selected
                            ? "border-[var(--blue)] bg-[var(--blue-tint-08)]"
                            : "border-[var(--border-field)] bg-[var(--surface-card)] hover:bg-[var(--surface-subtle)]",
                        )}
                      >
                        {/* Same `leading-5` / `mt-[3px]` pairing as 1.4's
                            rows — see the note there. */}
                        <RadioDot selected={selected} align="mt-[3px]" />
                        <span className="text-[14px] leading-5 text-[var(--ink-900)]">
                          {option.playerLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {acquisitionSource === "other" && (
                  <div>
                    <label
                      htmlFor="onboarding-acquisition-detail"
                      className={CLAIM_LABEL}
                    >
                      Where?
                    </label>
                    <input
                      id="onboarding-acquisition-detail"
                      value={acquisitionDetail}
                      onChange={(e) => setAcquisitionDetail(e.target.value)}
                      placeholder="A podcast, a newsletter, a clinic"
                      maxLength={ACQUISITION_DETAIL_MAX}
                      autoComplete="off"
                      className={CLAIM_FIELD}
                    />
                  </div>
                )}
              </div>
              <ClaimActions gap={16}>
                <button
                  type="button"
                  disabled={!acquisitionSource || isPending}
                  data-onboarding-continue
                  onClick={finishFromHeardAbout}
                  className={CLAIM_BUTTON}
                >
                  {/* actions.ts's RESOLUTION sends the college answer to
                      /claim/program?intent=join, not the dashboard — so this
                      label has to branch too, or it lies on the college path. */}
                  {college === "yes" ? "Find my program" : "Go to my dashboard"}
                </button>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={skipHeardAbout}
                  className={CLAIM_LINK}
                >
                  Skip
                </button>
              </ClaimActions>
            </>
          ) : (
            <>
              {/* Screen 3.1 — the guardian acknowledgment. The title is
                  `text-title`, not `text-title-lg`: the design draws this as
                  the smaller pane where the account holder stops being the
                  subject. The eyebrow is the step counter, so this run reads
                  Step 3 of 3 like the player's reads Step 5 of 5. */}
              <div className="flex flex-col" style={{ gap: 6 }}>
                <span className="eyebrow">{stepLabel(4, persona)}</span>
                <h1 className="text-title">Who&apos;s playing?</h1>
                <p className="text-body-sm" style={{ maxWidth: "56ch" }}>
                  Everything in Advantage will be about this player. You hold
                  the account; when they&apos;re ready, contact us and
                  we&apos;ll hand it over with you.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-[1.4fr_1fr]">
                <div>
                  <label htmlFor="guardian-player-name" className={CLAIM_LABEL}>
                    Player&apos;s name
                  </label>
                  <input
                    id="guardian-player-name"
                    value={playerName}
                    onChange={(e) => setPlayerName(e.target.value)}
                    // Off, deliberately: the browser's saved identity is the
                    // adult holding the account, and the one name this field
                    // must not autofill is theirs.
                    autoComplete="off"
                    className={CLAIM_FIELD}
                  />
                </div>
                <div>
                  <label htmlFor="guardian-class-year" className={CLAIM_LABEL}>
                    Graduating class
                  </label>
                  <ClaimSelect
                    id="guardian-class-year"
                    value={classYear}
                    onChange={(e) => setClassYear(e.target.value)}
                    className={cn(classYear === "" && "text-[var(--ink-400)]")}
                  >
                    <option value="" disabled>
                      Select year
                    </option>
                    {guardianClassYears().map((year) => (
                      <option key={year} value={year}>
                        {year}
                      </option>
                    ))}
                  </ClaimSelect>
                </div>
              </div>

              <div className="flex flex-col gap-3 rounded-[var(--radius-element)] border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-5 py-4">
                <span className="eyebrow">If the player is under 18</span>
                {/* The same 14px check the join page's sharing terms carry,
                    in ink and never blue. `AuthCheckbox` below fills Signal
                    Blue with a white check when it is set, and blue ticks here
                    would put four blue checkmarks in one column with only the
                    last one meaning anything. Ink keeps the accent on the one
                    control that records consent. */}
                <div className="flex flex-col">
                  {GUARDIAN_ACKNOWLEDGMENTS.map((row, index) => (
                    <div
                      key={row}
                      className={cn(
                        "flex gap-2.5",
                        index === 0
                          ? "pb-[9px]"
                          : "border-t border-[var(--border-hairline)] py-[9px]",
                        index === GUARDIAN_ACKNOWLEDGMENTS.length - 1 && "pb-0",
                      )}
                    >
                      <TermMark tone="ink" />
                      <span className="text-body-sm">{row}</span>
                    </div>
                  ))}
                </div>
                <div className="flex items-start gap-2.5 border-t border-[var(--border-hairline)] pt-3">
                  {/* AuthCheckbox is label-less by design: wrapping the copy
                      in the control's own <label> would make the terms link
                      toggle the box on the way out. Sibling text, bound with
                      aria-describedby — same shape as the sign-up consent. */}
                  <AuthCheckbox
                    id="guardian-consent"
                    checked={consent}
                    onChange={setConsent}
                    aria-label={`I'm ${playerPossessive} parent or legal guardian and I agree to the above`}
                    aria-describedby="guardian-consent-copy"
                  />
                  <span
                    id="guardian-consent-copy"
                    className="text-body-sm"
                    style={{ color: "var(--ink-900)", maxWidth: "52ch" }}
                  >
                    I&apos;m {playerPossessive} parent or legal guardian and I
                    agree to the above.{" "}
                    <a
                      href={GUARDIAN_TERMS_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-sm text-[var(--blue)] transition-colors duration-[var(--duration-hover)] hover:text-[var(--blue-hover)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
                    >
                      Read the guardian terms
                    </a>
                    .
                  </span>
                </div>
              </div>

              {/* 3.1 gives Continue no companion line and no Skip — consent
                  has no soft exit. Back is the one thing beside it: a parent
                  who tapped the wrong persona returns to 1.3 to fix it. */}
              <ClaimActions gap={16}>
                <button
                  type="button"
                  disabled={!guardianReady || isPending}
                  data-onboarding-continue
                  onClick={submitGuardian}
                  className={CLAIM_BUTTON}
                >
                  Continue
                </button>
              </ClaimActions>
            </>
          )}

          {error && (
            <p role="alert" className="text-[12px] text-[var(--danger)]">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
