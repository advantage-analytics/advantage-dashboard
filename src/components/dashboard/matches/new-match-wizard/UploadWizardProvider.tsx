"use client";

import { useAdminWizardMode } from "./admin-mode";
import {
  createContext,
  use,
  useCallback,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { useRouter } from "next/navigation";
import type { ProviderId } from "@/lib/services/upload";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import type { EventPreset, MatchDraft } from "./types";
import type { ScoutingRefill } from "./scouting-refill";
import type { CreatedMatch } from "./upload-progress";
import {
  useUploadMatchWizard,
  type SeedSubject,
  type UseUploadMatchWizardReturn,
  type VideoUploadEvent,
} from "./useUploadMatchWizard";
import { useDraftSaving } from "./useDraftSaving";
import {
  useDuplicateMatch,
  type DuplicateMatchCheck,
} from "./useDuplicateMatch";
import { useScoreCheck } from "./useScoreCheck";
import { useAutoAdvance } from "./useAutoAdvance";
import { useWizardGates, type WizardGates } from "./useWizardGates";
import { useWizardKeys } from "./useWizardKeys";
import { jumpToMissingField } from "./MissingFieldsPill";
import { trackContinueBlocked } from "./upload-analytics";
import {
  continueLabelFor,
  stepHeading,
  subjectFirstNameOf,
} from "./wizard-view";
import { verifySendLabel } from "./verify-offer";

/**
 * The wizard page's one context: state, actions and meta.
 *
 * This provider is the only place that knows the state comes from
 * `useUploadMatchWizard`. The step bodies and footer pieces read the interface,
 * so each can be composed into the shell without the page drilling fifty
 * props through it.
 */
export interface UploadWizardContextValue {
  /**
   * The hook's API exactly as it returns it — state and handlers together.
   * Re-splitting fifty fields into a second shape here would be a copy that
   * drifts from the hook's own `UseUploadMatchWizardReturn`.
   */
  wizard: UseUploadMatchWizardReturn;
  /** What the page derives from it: heading, gates, which notices show. */
  view: WizardGates & {
    title: string;
    description: string;
    continueLabel: string;
    subjectFirstName: string | null;
    /** A checked video is about to move the file step on by itself. */
    movingOn: boolean;
    scoreCheckVisible: boolean;
    /** The details step's "already uploaded this match" check. */
    duplicate: DuplicateMatchCheck;
    /** "No, it was a one-set match" is in force — the notice's Undo line. */
    oneSetSettled: boolean;
    /** The viewer has never created a match — the trim step's caption. */
    firstUpload: boolean;
    /**
     * The details step's blanks, "|"-joined, once Continue has been pressed
     * past them; "" before. `DetailsStepContent` marks each one red.
     */
    flaggedMissing: string;
  };
  /** What the page itself adds on top of the hook's handlers. */
  actions: {
    /** The primary button and plain Enter — the step's own continue. */
    continue: () => void;
    /**
     * The primary button was pressed while asleep. Records why
     * (`upload_continue_blocked`); changes nothing on screen.
     */
    continueBlocked: () => void;
    /** Marks the details step's blanks red and goes to the first. */
    showMissing: () => void;
    /** Writes the draft row, then leaves — only if the write worked. */
    saveDraft: () => Promise<void>;
    dismissScoreCheck: () => void;
    /** Switches to best of 1, remembering the format to Undo back to. */
    chooseOneSet: () => void;
    undoOneSet: () => void;
  };
  meta: {
    /** The content column, for the keyboard walk and the missing-field jump. */
    contentRef: RefObject<HTMLDivElement | null>;
    exitHref: string;
    /** The line this flow is filling. A preset IS the line it came from. */
    preset: EventPreset | null;
    onSwitchPreset: (next: EventPreset) => void;
    draftRefusal: string | null;
    /** The flow fills an existing scouting match, whose subject is settled. */
    refillsMatch: boolean;
    workspaceKind: "team" | "personal";
  };
}

const UploadWizardContext = createContext<UploadWizardContextValue | null>(
  null,
);

export function useUploadWizard(): UploadWizardContextValue {
  const value = use(UploadWizardContext);
  if (!value) {
    throw new Error("useUploadWizard must be used inside UploadWizardProvider");
  }
  return value;
}

export interface UploadWizardProviderProps {
  onCreated: (match: CreatedMatch) => void;
  onVideoUpload: (event: VideoUploadEvent) => void;
  exitHref: string;
  preset: EventPreset | null;
  onSwitchPreset: (next: EventPreset) => void;
  draft: MatchDraft | null;
  draftRefusal: string | null;
  initialProvider: ProviderId | null;
  preferredProvider: ProviderId | null;
  initialSubject: SeedSubject | null;
  /** The existing scouting match this flow re-uploads — see the hook. */
  scoutingRefill?: ScoutingRefill | null;
  /** The entry page's count: the viewer has never created a match. */
  firstUpload?: boolean;
  children: ReactNode;
}

export function UploadWizardProvider({
  onCreated,
  onVideoUpload,
  exitHref,
  preset,
  onSwitchPreset,
  draft,
  draftRefusal,
  initialProvider,
  preferredProvider,
  initialSubject,
  scoutingRefill = null,
  firstUpload = false,
  children,
}: UploadWizardProviderProps) {
  const admin = useAdminWizardMode();
  const router = useRouter();
  // Which workspace this match will be created in, and billed against.
  const workspaces = useWorkspace();

  // `onOpenChange(false)` fires both when the user backs out and when a match
  // is committed. onCreated lands first in the success path, so this ref tells
  // the two apart without the hook needing to know it is on a page.
  const createdRef = useRef(false);
  const handleCreated = useCallback(
    (match: CreatedMatch) => {
      createdRef.current = true;
      onCreated(match);
    },
    [onCreated],
  );
  const handleOpenChange = useCallback(
    (open: boolean) => {
      if (!open && !createdRef.current) router.push(exitHref);
    },
    [router, exitHref],
  );

  const wizard = useUploadMatchWizard({
    open: true,
    onOpenChange: handleOpenChange,
    onCreated: handleCreated,
    onVideoUpload,
    preset,
    draft,
    initialProvider,
    preferredProvider,
    initialSubject,
    scoutingRefill,
  });
  const { step } = wizard;

  const contentRef = useRef<HTMLDivElement>(null);
  const saveDraft = useDraftSaving(wizard, exitHref);
  const scoreCheck = useScoreCheck({
    step,
    formData: wizard.formData,
    provider: wizard.selectedProvider,
    handleCreateMatch: wizard.handleCreateMatch,
    handleFormatChange: wizard.handleFormatChange,
  });
  // Asked on the details step. Not where the match being filled may already
  // exist — a line's own match, a scouting refill — since it would find
  // itself, and not in the admin console, whose uploads are for somebody
  // else's workspace that this session's own reads do not describe.
  const duplicateSubject = wizard.whoPlayed.subject;
  const duplicate = useDuplicateMatch({
    enabled:
      step === "match" &&
      // Saving creates the match: asked then, it would find itself.
      !wizard.isCreating &&
      !preset &&
      !wizard.attachedLine &&
      scoutingRefill === null &&
      !admin,
    programId:
      workspaces.active.kind === "team"
        ? (wizard.whoPlayed.programId ?? workspaces.active.id)
        : null,
    playerName:
      wizard.formData.playerName ||
      (duplicateSubject?.kind === "roster"
        ? duplicateSubject.name
        : duplicateSubject?.kind === "scouting"
          ? ""
          : (wizard.whoPlayed.uploaderName ?? "")),
    opponentName: wizard.formData.opponentName,
    date: wizard.formData.date,
    durationMs: wizard.formData.duration ?? 0,
  });
  const stepGates = useWizardGates(
    wizard,
    scoreCheck.unanswered,
    duplicate.unanswered,
  );
  const movingOn = useAutoAdvance(wizard, stepGates);
  // Still the same check to the reader, so Continue stays asleep through it.
  const gates = movingOn ? { ...stepGates, continueDisabled: true } : stepGates;

  const saveHandler =
    step === "provider"
      ? wizard.handleProviderContinue
      : step === "file"
        ? wizard.handleFileContinue
        : step === "trim"
          ? wizard.handleTrimContinue
          : admin?.attachment
            ? wizard.handleCreateMatch
            : scoreCheck.saveMatch;
  // The step Continue was last pressed on with blanks, so the red marks show
  // there and nowhere else — moving away and back starts clean.
  const [flaggedStep, setFlaggedStep] = useState<typeof step | null>(null);
  const missingLabels = gates.missing.labels;
  // Nothing on this page to point at (only an earlier step's answers are
  // blank): Continue runs the save, whose refusal names them, rather than
  // doing nothing — the dead button this replaced.
  const showMissing = useCallback(() => {
    setFlaggedStep(step);
    if (!jumpToMissingField(contentRef.current, missingLabels)) saveHandler();
  }, [step, missingLabels, saveHandler]);
  const flaggedMissing =
    flaggedStep === step && step === "match" ? missingLabels.join("|") : "";

  // On the details step, blanks turn Continue into "show me what's missing".
  const continueHandler = gates.gatedByMissing ? showMissing : saveHandler;

  // The same `gates.continueDisabled` the footer button is disabled by.
  useWizardKeys({
    contentRef,
    canGoBack: step !== wizard.firstStep,
    onBack: wizard.handleBack,
    continueDisabled: gates.continueDisabled,
    onContinue: continueHandler,
  });

  // A disabled button fires no click, so a press on the sleeping Continue was
  // invisible to analytics. The console's staff are not the funnel.
  const blockedReason = gates.blockedReason;
  const provider = wizard.selectedProvider;
  const continueBlocked = useCallback(() => {
    // Save match asleep behind the duplicate warning, which sits at the top of
    // a long step: a press on it brings the question back into view, so the
    // button is never dead without a reason on screen.
    if (blockedReason === "duplicate_match") {
      document
        .querySelector("[data-duplicate-notice]")
        ?.scrollIntoView({ block: "center" });
    }
    if (admin || !blockedReason) return;
    trackContinueBlocked(step, blockedReason, provider);
  }, [admin, blockedReason, step, provider]);

  const subjectFirstName = subjectFirstNameOf({
    whoPlayed: wizard.whoPlayed,
    preset,
    playerName: wizard.formData.playerName,
  });

  // Not memoized: the hook hands back a new object on every render, so a memo
  // here would never hit — and every consumer re-renders with the page anyway.
  const value: UploadWizardContextValue = {
    wizard,
    view: {
      ...gates,
      ...stepHeading({
        step,
        isProcessingProvider: wizard.isProcessingProvider,
        line: preset,
        subjectFirstName,
      }),
      // The verify switch on and not yet paid: Send pays first.
      continueLabel:
        (step === "match" && !wizard.isCreating
          ? verifySendLabel(wizard.verifyOffer)
          : null) ?? continueLabelFor(step, wizard.isCreating),
      subjectFirstName,
      movingOn,
      scoreCheckVisible: scoreCheck.visible,
      oneSetSettled: scoreCheck.oneSetSettled,
      firstUpload,
      flaggedMissing,
      duplicate,
    },
    actions: {
      continue: continueHandler,
      continueBlocked,
      showMissing,
      saveDraft,
      dismissScoreCheck: scoreCheck.dismiss,
      chooseOneSet: scoreCheck.chooseOneSet,
      undoOneSet: scoreCheck.undoOneSet,
    },
    meta: {
      contentRef,
      exitHref,
      preset,
      onSwitchPreset,
      draftRefusal,
      refillsMatch: scoutingRefill !== null,
      workspaceKind: workspaces.active.kind === "team" ? "team" : "personal",
    },
  };

  return <UploadWizardContext value={value}>{children}</UploadWizardContext>;
}
