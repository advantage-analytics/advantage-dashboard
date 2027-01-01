import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import * as types from "@/components/dashboard/matches/new-match-wizard/types";
import * as validation from "@/components/dashboard/matches/new-match-wizard/validation";
import * as wizardView from "@/components/dashboard/matches/new-match-wizard/wizard-view";
import * as scoreState from "@/components/dashboard/matches/new-match-wizard/score-state";
import * as subjectEligibility from "@/components/dashboard/matches/new-match-wizard/subject-eligibility";
import * as opponentTeam from "@/components/dashboard/matches/new-match-wizard/opponent-team";
import * as teammates from "@/components/dashboard/matches/new-match-wizard/teammates";
import * as scoutingSeats from "@/components/dashboard/matches/new-match-wizard/scouting-seats";
import * as scoutingRefill from "@/components/dashboard/matches/new-match-wizard/scouting-refill";
import * as styleSaveOffer from "@/components/dashboard/matches/new-match-wizard/style-save-offer";
import * as courtOptions from "@/components/dashboard/matches/new-match-wizard/court-options";
import * as verifyOffer from "@/components/dashboard/matches/new-match-wizard/verify-offer";
import { buildMatchData } from "@/components/dashboard/matches/new-match-wizard/utils";
import { createLoader } from "./vm-modules";
import * as scoreFormat from "@/lib/ui/score-format";
import * as uploadProgress from "@/components/dashboard/matches/new-match-wizard/upload-progress";
import * as adminApproval from "@/lib/admin/uploads/approval";
import * as quota from "@/lib/services/splitstep/quota";
import * as draftTarget from "@/lib/wizard/draft-target";
import { secondsLeft } from "@/lib/data/usage-format";
import * as billingPlans from "@/lib/billing/plans";
import * as planCopy from "@/lib/billing/plan-copy";
import * as userPlan from "@/lib/user/plan";
import * as personName from "@/lib/data/person-name";
import type {
  UseUploadMatchWizardProps,
  UseUploadMatchWizardReturn,
} from "@/components/dashboard/matches/new-match-wizard/useUploadMatchWizard";
import type { RosterFullRow } from "@/lib/data/roster-shared";
import type { Workspace } from "@/lib/workspace/types";

/**
 * The roster the mocked `program_roster_full` returns — every player id the
 * hook specs pick, so a `whoPlayed.choose()` in those specs names someone the
 * eligibility check can find. Override per harness with `roster`.
 */
export const DEFAULT_ROSTER_IDS = [
  "athlete",
  "first",
  "second",
  "wrong",
  "right",
] as const;

export function rosterRow(
  playerId: string,
  overrides: Partial<RosterFullRow> = {},
): RosterFullRow {
  return {
    player_id: playerId,
    user_id: null,
    display_name: `Player ${playerId}`,
    email: null,
    role: "player",
    lineup_spot: null,
    managed_by: "player",
    ...overrides,
  };
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Execute the real hook with deterministic hook slots and controlled IO.
 * This tests state/handler contracts, not React rendering or browser events. */
export function uploadWizardHarness(
  options: {
    team?: boolean;
    /** The viewer is a parent whose personal matches are this junior's. */
    juniorName?: string;
    adminFetch?: (
      url: string,
      init: { body: unknown },
    ) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;
    admin?: import("@/components/dashboard/matches/new-match-wizard/admin-mode").AdminWizardMode;
    props?: Partial<UseUploadMatchWizardProps>;
    /** Overrides on the active workspace — `programStatus`, `role`, … */
    workspace?: Partial<Workspace>;
    /** What `program_roster_full` returns. Defaults to `DEFAULT_ROSTER_IDS`. */
    roster?: RosterFullRow[];
    /** A roster RPC failure: `{ error }` instead of rows. */
    rosterError?: string;
    /**
     * Successive answers to a live `programs.status` read
     * (`refreshApproval()`), consumed in call order and the last one held
     * once exhausted. An entry of `"error"` is a failed read (`{ error }`,
     * mapped to `"unknown"`). Defaults to one read of the workspace's own
     * `programStatus`, so a spec that never calls `refreshApproval()` need
     * not set this.
     */
    programStatusReads?: (
      "unclaimed" | "claim_pending" | "active" | "suspended" | "error"
    )[];
    /**
     * The viewer's own live `program_players` row, as the hook's direct read
     * returns it — the owner-who-plays case the RPC leaves out.
     */
    ownProfile?: subjectEligibility.OwnProfileRow | null;
    /**
     * The `id` every `programs` read answers with, beside its status — what
     * the save's `program_key` → id lookup resolves an opponent program to.
     * Unset, the read carries no id, as before.
     */
    opponentProgramId?: string;
    /**
     * What the `saveMatchDraft` server action answers. `"refused"` is the
     * null it returns for no workspace context, no signed-in user, or a
     * database/RLS error — the branch `saveDraft()` reports as `false`.
     * `"dropped"` and `"stale"` reject instead: a lost connection, and a
     * deploy that retired the action. Defaults to a successful write.
     */
    draftSave?: "saved" | "refused" | "dropped" | "stale";
    /** Collects what the save hands `createProcessingJob`, then the upload. */
    processingJobs?: Record<string, unknown>[];
    /** The form a previous visit autosaved, as localStorage hands it back. */
    storedFormData?: Partial<types.FormData>;
    /**
     * A localStorage that outlives one harness: hand the same map to a second
     * one for a reload or a later visit. With it set the hook runs the REAL
     * storage helpers (`utils.ts`), and `runTimers()` fires the autosave.
     */
    storage?: Map<string, string>;
    /**
     * This month's cap, in seconds, as `monthlyCapSecondsFor()` reports it.
     * The stubbed usage reads return zero used, so this is also the remaining
     * allowance — `0` is the spent-month case. Defaults to 2 hours.
     */
    quotaCapSeconds?: number;
    /** A personal player's credits, from `readCreditBalance`. Defaults to 0. */
    creditSeconds?: number;
    /** The day `plansOnSale()` is asked on. Defaults to the real one. */
    plansNow?: Date;
    /**
     * Successive answers of `/api/splitstep/hours-left`, the past-due
     * re-read, consumed in call order with the last one held. `"error"` is a
     * 503, `"offline"` a rejected fetch. Unset, the route answers the generic
     * `{ success: true }`, which says nothing about the payment.
     */
    hoursLeftReads?: (Record<string, unknown> | "error" | "offline")[];
    /**
     * What `contribute_opponent_player` answers, given the call's arguments:
     * the new row's id as `data`, or an `error` for a refusal. Unset, the RPC
     * stays unstubbed and throws, as it always has here. Every call is
     * recorded in `contributions` either way.
     */
    contributeOpponentPlayer?: (args: Record<string, unknown>) => {
      data: string | null;
      error: { message: string } | null;
    };
    /**
     * What `record_scouted_player` answers, given the call's arguments: the
     * team's `scouted_players` row id as `data`, or an `error` for a
     * refusal. Unset, the RPC stays unstubbed and throws. Every call is
     * recorded in `scoutedRecords`.
     */
    recordScoutedPlayer?: (args: Record<string, unknown>) => {
      data: string | null;
      error: { message: string } | null;
    };
  } = {},
) {
  const slots: any[] = [];
  let cursor = 0;
  let dirty = true;
  let effects: (() => void)[] = [];
  // A full `Workspace`, because `uploadEligibility()` reads the status, the
  // policy ladder and the player switches — a partial one reads as
  // "status unknown" and refuses everything.
  const active: Workspace = {
    id: options.team ? "team-a" : "user",
    kind: options.team ? "team" : "personal",
    name: options.team ? "Team A" : "Personal",
    team: null,
    orgType: options.team ? "college" : null,
    timeZone: "UTC",
    role: options.team ? "coach" : "owner",
    mark: "T",
    canSubmitVideo: true,
    programStatus: options.team ? "active" : null,
    playersCanUpload: true,
    memberUploadEnabled: true,
    uploadPolicy: "everyone",
    eventsPolicy: "staff",
    myPlayerId: null,
    ...options.workspace,
  };
  const workspace = {
    active,
    viewer: {
      id: "user",
      name: "Riley Player",
      juniorName: options.juniorName ?? null,
    },
  };
  const roster =
    options.roster ?? DEFAULT_ROSTER_IDS.map((id) => rosterRow(id));
  /** Every `determineWinner()` call's arguments — `[3]` is the attribution. */
  const winnerCalls: unknown[][] = [];
  /** Every draft the hook asked `saveMatchDraft` to write, in order. */
  const draftSaves: { id: string }[] = [];
  /** Every `trackUploadChoiceChanged()` the hook made, as the event's props. */
  const choiceEvents: Record<string, unknown>[] = [];
  /** Every `trackContinueRefused()` the hook made, as the event's props. */
  const continueRefusals: Record<string, unknown>[] = [];
  /** Every `contribute_opponent_player` call's arguments, in order. */
  const contributions: Record<string, unknown>[] = [];
  /** Every `record_scouted_player` call's arguments, in order. */
  const scoutedRecords: Record<string, unknown>[] = [];
  /** Every form the autosave put in localStorage, in order. */
  const formSaves: unknown[] = [];
  const draftDeletes: string[] = [];
  /** Every matchId the hook asked `deleteMatchDraftsForMatch` to sweep. */
  const draftDeletesForMatch: string[] = [];
  const parses = new Map<string, ReturnType<typeof deferred<any>>>();
  const checks = new Map<string, ReturnType<typeof deferred<any>>>();
  const apiChecks = new Map<string, ReturnType<typeof deferred<any>>>();
  const writes: unknown[] = [];
  /**
   * Every call on the shared query chain, in order — `from` included — so a
   * spec can tell an `update(…).eq("id", M)` from an `insert(…)`.
   */
  const queryCalls: { method: string; args: unknown[] }[] = [];
  const stored = options.storage ?? new Map<string, string>();
  const timers = new Map<number, () => void>();
  let timerId = 0;
  const storage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  };
  const storageHelpers = options.storage
    ? createLoader({ globals: { localStorage: storage } }).load(
        "src/components/dashboard/matches/new-match-wizard/utils.ts",
      )
    : null;
  function memo(factory: () => any, deps?: unknown[]) {
    const index = cursor++;
    const prior = slots[index];
    if (!prior || !deps || deps.some((v, i) => !Object.is(v, prior.deps[i])))
      slots[index] = { deps, value: factory() };
    return slots[index].value;
  }
  const react = {
    useState(initial: any) {
      const index = cursor++;
      if (!(index in slots))
        slots[index] = typeof initial === "function" ? initial() : initial;
      return [
        slots[index],
        (value: any) => {
          const next =
            typeof value === "function" ? value(slots[index]) : value;
          if (!Object.is(slots[index], next)) {
            slots[index] = next;
            dirty = true;
          }
        },
      ];
    },
    useRef: (value: unknown) => memo(() => ({ current: value }), []),
    useMemo: memo,
    useCallback: (callback: unknown, deps: unknown[]) =>
      memo(() => callback, deps),
    useEffect(effect: () => (() => void) | void, deps: unknown[]) {
      const index = cursor++;
      const prior = slots[index];
      if (!prior || deps.some((v, i) => !Object.is(v, prior.deps[i]))) {
        effects.push(() => {
          prior?.cleanup?.();
          slots[index].cleanup = effect();
        });
        slots[index] = { deps };
      }
    },
  };
  const query: any = new Proxy(
    {},
    {
      get: (_, key) => {
        if (key === "then")
          return (resolve: (value: unknown) => void) =>
            resolve({
              data: writes.length ? [{ id: "created-match" }] : [],
              error: null,
            });
        if (key === "single")
          return async () => ({
            data: { first_name: "Riley", last_name: "Player" },
          });
        if (key === "insert" || key === "update")
          return (row: unknown) => {
            writes.push(row);
            queryCalls.push({ method: key, args: [row] });
            return query;
          };
        return (...args: unknown[]) => {
          queryCalls.push({ method: String(key), args });
          return query;
        };
      },
    },
  );
  // The hook's one direct roster read: the viewer's own profile row.
  const ownProfileQuery: any = new Proxy(
    {},
    {
      get: (_, key) => {
        if (key === "then")
          return (resolve: (value: unknown) => void) =>
            resolve({
              data: options.ownProfile ? [options.ownProfile] : [],
              error: null,
            });
        return () => ownProfileQuery;
      },
    },
  );
  // `refreshApproval()`'s read of `programs.status` (T13). Each call
  // consumes the next entry of `programStatusReads`, holding the last one
  // once exhausted, so a spec can script "unknown, then active" for a Retry.
  let rosterRpcCallCount = 0;
  let hoursLeftCallCount = 0;
  let programStatusCallCount = 0;
  const programStatusReads = options.programStatusReads ?? [
    (active.programStatus ?? "active") as
      "unclaimed" | "claim_pending" | "active" | "suspended",
  ];
  const programStatusQuery: any = new Proxy(
    {},
    {
      get: (_, key) => {
        if (key === "single" || key === "maybeSingle") {
          return async () => {
            const index = Math.min(
              programStatusCallCount,
              programStatusReads.length - 1,
            );
            programStatusCallCount++;
            const read = programStatusReads[index];
            if (read === "error") {
              return { data: null, error: { message: "network error" } };
            }
            return {
              data: options.opponentProgramId
                ? { status: read, id: options.opponentProgramId }
                : { status: read },
              error: null,
            };
          };
        }
        return () => programStatusQuery;
      },
    },
  );
  const supabase = {
    auth: { getUser: async () => ({ data: { user: { id: "user" } } }) },
    from: (table: string) => {
      if (table === "program_players") return ownProfileQuery;
      if (table === "programs") return programStatusQuery;
      queryCalls.push({ method: "from", args: [table] });
      return query;
    },
    // By name, so an RPC this harness has never heard of fails loudly
    // instead of being answered with — and counted as — a roster.
    rpc: async (fn: string, args?: Record<string, unknown>) => {
      // The team pool total behind the footer meter: a scalar.
      if (fn === "program_usage_total") return { data: 0, error: null };
      if (
        fn === "contribute_opponent_player" &&
        options.contributeOpponentPlayer
      ) {
        contributions.push(args ?? {});
        return options.contributeOpponentPlayer(args ?? {});
      }
      if (fn === "record_scouted_player" && options.recordScoutedPlayer) {
        scoutedRecords.push(args ?? {});
        return options.recordScoutedPlayer(args ?? {});
      }
      if (fn !== "program_roster_full")
        throw new Error(`upload-wizard-hook: unstubbed rpc "${fn}"`);
      rosterRpcCallCount++;
      return options.rosterError
        ? { data: null, error: { message: options.rosterError } }
        : { data: roster, error: null };
    },
  };
  const dependencies: Record<string, unknown> = {
    react,
    "./admin-mode": { useAdminWizardMode: () => options.admin ?? null },
    // Analytics only: the hook calls these and ignores what they return.
    "./upload-analytics": {
      trackVideoSelected: () => {},
      trackVideoRejected: () => {},
      trackFormatSelected: () => {},
      trackUploadChoiceChanged: (
        choice: Record<string, unknown>,
        provider: string | null,
      ) => choiceEvents.push({ ...choice, provider }),
      trackContinueRefused: (
        step: string,
        reason: string,
        provider: string | null,
      ) => continueRefusals.push({ step, reason, provider }),
    },
    "@/lib/utils": { capitalize: (value: string) => value },
    "next/navigation": { useRouter: () => ({ refresh() {} }) },
    "@/lib/supabase/client": { createClient: () => supabase },
    "@/components/dashboard/workspace-provider": {
      useWorkspace: () => workspace,
    },
    "@/lib/services/upload": {
      // "splitstep" is the real video id, so a test can pass it typed.
      getProviderKind: (id: string) =>
        id === "video" || id === "splitstep" ? "processing" : "import",
      providerKindOrNull: (id: string) =>
        id === "video" || id === "splitstep" ? "processing" : "import",
      isProviderSupported: () => true,
      getProviderStrategy: () => ({
        validateFile: (file: File) =>
          checks.get(file.name)?.promise ?? { success: true },
        getAcceptString: () => ".csv",
        minTrimSeconds: 0,
        // The real strategy's rule is the same whole-window one; the quota
        // sentences are checked against this figure, so it must be the
        // fixture's single source of the billable amount too.
        billableSeconds: (startSeconds: number, endSeconds: number) =>
          Math.max(0, endSeconds - startSeconds),
      }),
    },
    "@/lib/services/upload/parsers": {
      hasParser: async () => true,
      getParser: async () => ({
        parse: (file: File) => parses.get(file.name)!.promise,
      }),
    },
    "@/lib/providers": { providers: [{ id: "video" }, { id: "swing-vision" }] },
    // The real resolver's ranking over this fixture's registry, where every id
    // is supported and "video" is the processing default. Stubbed rather than
    // loaded because the real module reads the real registry, whose default
    // is "splitstep" — `upload-provider-preference.spec.ts` pins that one.
    "./resolve-starting-provider": {
      DEFAULT_PROVIDER_ID: "video",
      resolveStartingProvider: ({
        linked,
        stored,
        preferred,
      }: {
        linked: string | null;
        stored: string | null;
        preferred: string | null;
      }) => linked || stored || preferred || "video",
    },
    // Unstubbed unless a spec asks for the jobs: the save then throws here,
    // after the row is written, as it always has.
    "@/lib/services/splitstep/submit-match-video": options.processingJobs
      ? {
          createProcessingJob: async (job: Record<string, unknown>) => {
            options.processingJobs!.push(job);
            return { id: "job-1" };
          },
          uploadAndSubmitVideo: async (job: Record<string, unknown>) => {
            options.processingJobs!.push(job);
          },
        }
      : {},
    "@/lib/services/splitstep/config": {
      currentBillingMonth: () => "2026-09",
      freeHoursReturnOn: () => "Oct 1",
    },
    // The resolver the meter reads: the harness's cap, on a fixed calendar
    // month, keyed the month way (before January 1, 2027).
    "@/lib/services/splitstep/allowance": {
      // The one rule of the real resolver these specs need beside the cap:
      // a failed renewal keeps the plan and holds no plan hours.
      allowanceFor: (billed: Partial<Workspace>) => ({
        ...(billed.planStatus === "past_due"
          ? { kind: "plan", capSeconds: 0, pastDue: true }
          : { kind: "beta", capSeconds: options.quotaCapSeconds ?? 7200 }),
        windowStart: new Date("2026-09-01T00:00:00Z"),
        windowEnd: new Date("2026-10-01T00:00:00Z"),
        windowed: false,
        billingMonth: "2026-09-01",
      }),
      allowanceResetsOn: () => "Oct 1",
    },
    "@/lib/services/splitstep/quota": {
      accountTypeFor: () => "user",
      monthlyCapSecondsFor: () => options.quotaCapSeconds ?? 7200,
      // Pure, so the real ones: the month filter and the team's total read
      // go to the harness's own Supabase mock.
      scopeToAllowance: quota.scopeToAllowance,
      readProgramUsedSeconds: quota.readProgramUsedSeconds,
      // Pure, so the real one.
      sumUsedSeconds: quota.sumUsedSeconds,
      readCreditBalance: async () => ({
        seconds: options.creditSeconds ?? 0,
        nextExpiresAt: null,
      }),
      // No paid verified match: the verify switch starts off.
      hasPaidMatch: async () => false,
      NO_CREDITS: quota.NO_CREDITS,
    },
    // `formatResetDate` is stubbed for a fixed date; `secondsLeft` is pure,
    // so the real clamp — the meter's remaining figure is what several of
    // these specs assert on.
    "@/lib/data/usage-format": { formatResetDate: () => "Oct 1", secondsLeft },
    // Pure, so the real ones: the plan a workspace is on, and whether plans
    // are on sale (which decides the paywall the wizard opens).
    "@/lib/billing/plans": {
      ...billingPlans,
      plansOnSale: () => billingPlans.plansOnSale(options.plansNow),
    },
    // Pure too: the words a team's footer meter closes with from January 1.
    "@/lib/billing/plan-copy": planCopy,
    "@/lib/user/plan": userPlan,
    "@/lib/data/person-name": personName,
    // Pure string constant shared with the admin upload file route's own 500
    // body; the hook string-matches it verbatim.
    "@/lib/admin/uploads/types": {
      SUBMISSION_RESPONSE_INTERRUPTED_MESSAGE:
        "Submission response was interrupted. Check this operation before retrying with the same file.",
    },
    // Pure: the console's own answer to "is this team uploadable".
    "@/lib/admin/uploads/approval": adminApproval,
    // Pure, and only read to describe the saved match to the success screen.
    "@/lib/ui/score-format": scoreFormat,
    "./upload-progress": uploadProgress,
    "@/lib/wizard/actions": {
      saveMatchDraft: async (draft: { id: string }) => {
        draftSaves.push(draft);
        if (options.draftSave === "dropped" || options.draftSave === "stale")
          throw new TypeError(options.draftSave);
        return options.draftSave === "refused"
          ? null
          : { id: draft.id, updatedAt: "2026-09-12T00:00:00.000Z" };
      },
      deleteMatchDraft: async (id: string) => {
        draftDeletes.push(id);
      },
      deleteMatchDraftsForMatch: async (matchId: string) => {
        draftDeletesForMatch.push(matchId);
      },
    },
    // Save draft's handler for a call that rejects outright. The real one
    // needs Next's error class and PostHog; this keeps its one rule, that a
    // retired action answers its own sentence over the caller's.
    "@/lib/ui/action-rejected": {
      actionRejectedWith: (sentence: string) => (error: Error) => ({
        ok: false,
        error: error.message === "stale" ? "Stale page." : sentence,
      }),
    },
    // Pure: the rule a draft's match is reused by (T20).
    "@/lib/wizard/draft-target": draftTarget,
    // Pure: the "use for future matches" rule the submit path re-decides.
    "./style-save-offer": styleSaveOffer,
    // A server action; the roster write itself is the RPC's to prove.
    "@/components/dashboard/team/roster-actions": {
      saveRosterPlayerStyle: async () => ({ ok: true }),
    },
    "./types": types,
    // Pure: whether the "their team" field is empty, for the line fallback.
    "./opponent-team": opponentTeam,
    "./teammates": teammates,
    // Pure: a scouting match's two seats, with the registry call handed in.
    "./scouting-seats": scoutingSeats,
    // Pure: the seed and the update of a scouting match's re-upload.
    "./scouting-refill": scoutingRefill,
    "./validation": validation,
    // Pure: `resumesPastSource`, the rule a reload resumes past step 1 by.
    "./wizard-view": wizardView,
    "./score-state": scoreState,
    "./court-options": courtOptions,
    // Pure: what the last step's verify switch offers.
    "./verify-offer": verifyOffer,
    // The real thing: pure, and it is the seam under test. It pulls in the
    // real `roster-shared` and `upload-eligibility` modules with it.
    "./subject-eligibility": subjectEligibility,
    "./utils": {
      STORAGE_KEYS: {
        UPLOADED_FILE: "file",
        SELECTED_PROVIDER: "provider",
        FORMAT_ANSWERED: "format",
        DRAFT_KEPT: "draft",
      },
      loadFormDataFromStorage: () => options.storedFormData ?? null,
      loadUploadedFileFromStorage: () => null,
      saveFormDataToStorage: (form: unknown) => formSaves.push(form),
      storedScoutingForm: () => "none",
      clearStorageData() {},
      ...(storageHelpers
        ? {
            STORAGE_KEYS: storageHelpers.STORAGE_KEYS,
            loadFormDataFromStorage: storageHelpers.loadFormDataFromStorage,
            saveFormDataToStorage: storageHelpers.saveFormDataToStorage,
            storedScoutingForm: storageHelpers.storedScoutingForm,
            clearStorageData: storageHelpers.clearStorageData,
          }
        : {}),
      formatFileSize: () => "1 KB",
      getAdjustedScores: (scores: unknown) => scores,
      determineWinner: (...args: unknown[]) => {
        winnerCalls.push(args);
        return { winner: {}, loser: {} };
      },
      // The real row builder, so `writes[0]` IS the row the hook would send:
      // `result`, `score.winner` and `stop_reason` are read off it by the
      // specs, and a stand-in that echoed the form would pass them all
      // without the hook ever building a row. Pure; its only inputs are the
      // settled form and the stubbed winner/loser above.
      buildMatchData,
    },
  };
  const source = fs.readFileSync(
    path.resolve(
      "src/components/dashboard/matches/new-match-wizard/useUploadMatchWizard.ts",
    ),
    "utf8",
  );
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const hookModule = {
    exports: {} as {
      useUploadMatchWizard: (
        props: UseUploadMatchWizardProps,
      ) => UseUploadMatchWizardReturn;
    },
  };
  vm.runInNewContext(compiled, {
    exports: hookModule.exports,
    require: (name: string) => {
      if (!(name in dependencies))
        throw new Error(`Unexpected dependency ${name}`);
      return dependencies[name];
    },
    console,
    Date,
    crypto,
    localStorage: storage,
    sessionStorage: storage,
    window: {
      setTimeout: (run: () => void) => {
        timers.set(++timerId, run);
        return timerId;
      },
      clearTimeout: (id: number) => void timers.delete(id),
      dispatchEvent() {},
    },
    setTimeout() {},
    CustomEvent: class {},
    FormData,
    FileReader: class {
      result = "data:application/octet-stream;base64,Zml4dHVyZQ==";
      onload?: () => void;
      readAsDataURL() {
        this.onload?.();
      }
    },
    fetch: async (url: string, init: { body: string }) => {
      if (url === "/api/splitstep/hours-left" && options.hoursLeftReads) {
        const reads = options.hoursLeftReads;
        const read = reads[Math.min(hoursLeftCallCount, reads.length - 1)];
        hoursLeftCallCount++;
        if (read === "offline") throw new TypeError("Failed to fetch");
        return read === "error"
          ? { ok: false, json: async () => ({ error: "Could not read usage" }) }
          : { ok: true, json: async () => read };
      }
      return url.startsWith("/api/admin/") && options.adminFetch
        ? options.adminFetch(url, init)
        : {
            ok: true,
            json: async () =>
              url === "/api/validate-file"
                ? (apiChecks.get(JSON.parse(init.body).fileName)?.promise ?? {
                    success: true,
                  })
                : { success: true },
          };
    },
  });
  const props: UseUploadMatchWizardProps = {
    open: true,
    onOpenChange() {},
    initialProvider: "swing-vision",
    ...options.props,
  };
  let current!: UseUploadMatchWizardReturn;
  function render() {
    let limit = 30;
    do {
      dirty = false;
      cursor = 0;
      effects = [];
      current = hookModule.exports.useUploadMatchWizard(props);
      effects.forEach((effect) => effect());
      if (--limit === 0) throw new Error("Hook did not settle");
    } while (dirty);
    return current;
  }
  async function flush() {
    for (let i = 0; i < 15; i++) {
      await Promise.resolve();
      if (dirty) render();
    }
    return current;
  }
  render();
  return {
    get current() {
      return current;
    },
    get programStatusCallCount() {
      return programStatusCallCount;
    },
    get rosterRpcCallCount() {
      return rosterRpcCallCount;
    },
    get hoursLeftCallCount() {
      return hoursLeftCallCount;
    },
    workspace,
    props,
    writes,
    queryCalls,
    winnerCalls,
    draftSaves,
    formSaves,
    /** Fire what is pending on `window.setTimeout` (the autosave), once. */
    runTimers() {
      const due = [...timers.values()];
      timers.clear();
      due.forEach((run) => run());
      if (dirty) render();
    },
    contributions,
    choiceEvents,
    continueRefusals,
    scoutedRecords,
    draftDeletes,
    draftDeletesForMatch,
    checks,
    apiChecks,
    parses,
    render,
    flush,
    async pick(name: string) {
      const pending = deferred<any>();
      parses.set(name, pending);
      const file = new File(["fixture"], name, { type: "text/csv" });
      current.handleFileChange({
        target: { files: [file] },
        currentTarget: { value: name },
      } as unknown as React.ChangeEvent<HTMLInputElement>);
      await flush();
      return pending;
    },
  };
}

export function parsedNames(
  playerName: string,
  opponentName = "Casey Opponent",
) {
  return {
    success: true,
    warnings: [],
    data: {
      playerName,
      opponentName,
      playerScores: [6],
      opponentScores: [4],
      // One set is the whole match in a best of 1 — a 6-4 in a best of 3
      // would stop at the "did it end early?" question.
      bestOf: "1",
      adScoring: true,
    },
  };
}
