"use client";

import { DetailsStepContent } from "@/components/dashboard/matches/new-match-wizard/DetailsStepContent";
import { SubjectBar } from "@/components/dashboard/matches/new-match-wizard/SubjectBar";
import { VerifySwitchCard } from "@/components/dashboard/matches/new-match-wizard/VerifySwitchCard";
import { WizardShell } from "@/components/dashboard/matches/new-match-wizard/WizardShell";
import {
  DEFAULT_FORM_DATA,
  type FormData,
} from "@/components/dashboard/matches/new-match-wizard/types";
import {
  verifyOffer,
  type VerifyOfferInput,
} from "@/components/dashboard/matches/new-match-wizard/verify-offer";
import {
  continueLabelFor,
  stepHeading,
} from "@/components/dashboard/matches/new-match-wizard/wizard-view";
import { WorkspaceProvider } from "@/components/dashboard/workspace-provider";
import type { Workspace, WorkspaceContextValue } from "@/lib/workspace/types";

const noop = () => {};

const WORKSPACE = {
  id: "22222222-2222-2222-2222-222222222222",
  kind: "team",
  name: "Northfield University",
  team: "mens",
  orgType: "college",
  timeZone: "America/New_York",
  role: "coach",
  mark: "NU",
  canSubmitVideo: true,
  myPlayerId: null,
} as unknown as Workspace;

const CONTEXT = {
  active: WORKSPACE,
  available: [WORKSPACE],
  viewer: {
    id: "viewer",
    email: "alex@example.com",
    name: "Alex Morgan",
    firstName: "Alex",
  },
} as unknown as WorkspaceContextValue;

const FORM: FormData = {
  ...DEFAULT_FORM_DATA,
  date: "2027-01-16",
  playerName: "Jake Sterling",
  opponentName: "Alejandro Lopes",
  playerTeamSchool: "Ohio State University",
  playerTeamSource: "typed",
  opponentTeamSchool: "Riverside Academy",
  opponentTeamSource: "typed",
  playerScores: [6, 4, 6],
  opponentScores: [3, 6, 2],
  adScoring: false,
  playOnLets: true,
  initialTopPlayerIsPlayer1: true,
};

const SUBJECT = {
  name: FORM.playerName,
  isSelf: false,
  playerId: null,
  userId: "viewer",
  rosterStyle: null,
  canSaveStyle: false,
};
const SCOUTING = { programName: WORKSPACE.name };
const TEAM_PROGRAM = { name: WORKSPACE.name, crestUrl: null };

/** A 1h 52m scouting video; each state varies who is billed for it. */
const OFFER: VerifyOfferInput = {
  workspaceKind: "team",
  scouting: true,
  plan: "free",
  allowanceKind: "season",
  windowed: true,
  admin: false,
  neededSeconds: 3600 + 52 * 60,
  verifiedCreditSeconds: 0,
  paidMatch: false,
  chosen: null,
};

const STATES: Record<string, Partial<VerifyOfferInput>> = {
  season: {},
  pilot: { allowanceKind: "pilot" },
  // No card: scouting film is offered a check on a team's season or pilot only.
  personal: {
    workspaceKind: "personal",
    plan: "player",
    allowanceKind: "plan",
  },
  unlimited: { allowanceKind: "unlimited" },
};

export function ScoutingVerifyPreview({ state }: { state: string }) {
  const offer = verifyOffer({ ...OFFER, ...(STATES[state] ?? STATES.season) });
  const heading = stepHeading({
    step: "match",
    isProcessingProvider: true,
    line: null,
    subjectFirstName: null,
  });
  return (
    <WorkspaceProvider value={CONTEXT}>
      <WizardShell
        stepIndex={3}
        stepCount={4}
        title={heading.title}
        description={heading.description}
        pinned={
          <SubjectBar
            subject={{ kind: "scouting" }}
            workspace={WORKSPACE}
            onNotSubject={noop}
            personalName={null}
            asAdmin={false}
          />
        }
        contentKey="match"
        contentClassName="mt-9"
        back={noop}
        continueLabel={continueLabelFor("match", false)}
        onContinue={noop}
        continueDisabled={false}
      >
        <DetailsStepContent
          formData={FORM}
          onInputChange={noop}
          onFormatChange={noop}
          onScoreChange={noop}
          onTiebreakChange={noop}
          isProcessingProvider
          workspaceKind="team"
          subject={SUBJECT}
          preset={null}
          attachedLine={null}
          onAttach={noop}
          onDetach={noop}
          exportRead={false}
          error={null}
          scoreCheckVisible={false}
          onScoreCheckDismiss={noop}
          oneSetSettled={false}
          onOneSet={noop}
          onUndoOneSet={noop}
          scouting={SCOUTING}
          teamProgram={TEAM_PROGRAM}
        />
        <VerifySwitchCard offer={offer} onChange={noop} />
      </WizardShell>
    </WorkspaceProvider>
  );
}
