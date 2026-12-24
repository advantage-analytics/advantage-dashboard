/** Made-up rows for every state a board card can be in. No clock, no reads. */

import type {
  AdminLabelBoard,
  AdminLabelBoardRow,
  LabellerBoard,
  LabellerSessionRow,
  LabellerTodoRow,
} from "@/lib/data/label-queue-server";
import type { FlagCounts } from "@/lib/services/labels/job-groups";
import { BOARD_NOW } from "../labels/fixture";

export const NOW = BOARD_NOW;
export const at = (hours: number) =>
  new Date(NOW + hours * 3_600_000).toISOString();

const LAKESHORE = "Lakeshore College · Women’s";
const HARBOR = "Harbor State · Men’s";

export const PEOPLE = [
  { id: "lena", name: "Lena Kovac", email: "lena@example.com" },
  { id: "maya-rao", name: "Maya Rao", email: "maya@example.com" },
  { id: "sam-ortiz", name: "Sam Ortiz", email: "sam@example.com" },
];

/** A row, with the split the board does not receive today: amber and grey. */
export type StateRow = AdminLabelBoardRow & { open?: FlagCounts };

const row = (n: number, over: Partial<StateRow>): StateRow => ({
  jobId: `state-${n}`,
  matchId: `state-m${n}`,
  player1Name: "Maya Okafor",
  player2Name: "Elena Vargas",
  programName: LAKESHORE,
  videoSeconds: 4500,
  urgency: "standard",
  dueAt: at(12),
  claimable: false,
  removable: false,
  sessionId: null,
  labellerId: null,
  labellerName: null,
  labellerPhotoUrl: null,
  assignedAt: null,
  claimedAt: null,
  submittedAt: null,
  publishedAt: null,
  sentBack: null,
  lastBeatAt: null,
  minutesWorked: 0,
  flags: null,
  ...over,
});

const held = (id: string, name: string) => ({
  labellerId: id,
  labellerName: name,
});

export const ROWS = {
  notStarted: row(1, {
    player1Name: "Jo Castellanos",
    player2Name: "Ruth Adeyemi",
    urgency: "express",
    videoSeconds: 3060,
    dueAt: at(5),
    removable: true,
  }),
  overdue: row(2, {
    player1Name: "Sam Arroyo",
    player2Name: "Ken Watanabe",
    programName: "Personal",
    dueAt: at(-1.5),
    removable: true,
  }),
  handedBack: row(3, {
    player1Name: "Theo Marchetti",
    player2Name: "Luis Ferreira",
    programName: HARBOR,
    videoSeconds: 5940,
    dueAt: at(17),
    sessionId: "state-s3",
    flags: { left: 23 },
    open: { amber: 9, grey: 14 },
  }),
  notOpened: row(4, {
    player1Name: "Priya Nair",
    player2Name: "Hana Mori",
    videoSeconds: 3900,
    dueAt: at(7),
    sessionId: "state-s4",
    ...held("sam-ortiz", "Sam Ortiz"),
    assignedAt: at(-3),
  }),
  working: row(5, {
    player1Name: "Theo Marchetti",
    player2Name: "Omar Haddad",
    programName: HARBOR,
    urgency: "express",
    videoSeconds: 3780,
    dueAt: at(2),
    sessionId: "state-s5",
    ...held("maya-rao", "Maya Rao"),
    lastBeatAt: at(-0.2),
    flags: { resolved: 27, total: 41 },
    open: { amber: 3, grey: 11 },
  }),
  quiet: row(6, {
    player1Name: "Maya Okafor",
    player2Name: "Sofia Lindqvist",
    videoSeconds: 4680,
    dueAt: at(-2),
    sessionId: "state-s6",
    ...held("lena", "Lena Kovac"),
    lastBeatAt: at(-72),
    flags: { resolved: 12, total: 38 },
    open: { amber: 8, grey: 18 },
  }),
  ready: row(7, {
    player1Name: "Jo Castellanos",
    player2Name: "Sofia Lindqvist",
    videoSeconds: 4140,
    dueAt: at(4),
    sessionId: "state-s7",
    ...held("maya-rao", "Maya Rao"),
    lastBeatAt: at(-0.5),
    flags: { resolved: 26, total: 30 },
    open: { amber: 0, grey: 4 },
  }),
  sentBack: row(8, {
    player1Name: "Ruth Adeyemi",
    player2Name: "Nina Kowalski",
    videoSeconds: 4320,
    dueAt: at(9),
    sessionId: "state-s8",
    ...held("sam-ortiz", "Sam Ortiz"),
    lastBeatAt: at(-1),
    flags: { left: 2 },
    open: { amber: 2, grey: 0 },
    sentBack: {
      at: at(-2),
      note: "Set 2, game 5 has two points merged into one.",
    },
  }),
  late: row(9, {
    player1Name: "Theo Marchetti",
    player2Name: "Ivan Horvat",
    programName: HARBOR,
    urgency: "express",
    videoSeconds: 3420,
    dueAt: at(-9),
    sessionId: "state-s9",
    ...held("maya-rao", "Maya Rao"),
    publishedAt: at(-6),
  }),
  published: row(10, {
    player1Name: "Jo Castellanos",
    player2Name: "Priya Natarajan",
    videoSeconds: 4860,
    dueAt: at(3),
    sessionId: "state-s10",
    ...held("lena", "Lena Kovac"),
    publishedAt: at(-2),
  }),
} satisfies Record<string, StateRow>;

export const ADMIN_BOARD: AdminLabelBoard = {
  todo: [ROWS.overdue, ROWS.notStarted, ROWS.handedBack],
  inProgress: [
    ROWS.quiet,
    ROWS.working,
    ROWS.ready,
    ROWS.notOpened,
    ROWS.sentBack,
  ],
  toCheck: [ROWS.late, ROWS.published],
  submitted: [],
};

export const EMPTY_ADMIN: AdminLabelBoard = {
  todo: [],
  inProgress: [],
  toCheck: [],
  submitted: [],
};

/* ── The labeller's side: no player, program or match on any row ─────────── */

export type MineRow = LabellerSessionRow & {
  open?: FlagCounts;
  /** Given by an admin rather than claimed. */
  given?: boolean;
  /** Passed by an admin after publishing. */
  checked?: boolean;
};

const mine = (over: Partial<MineRow>): MineRow => ({
  sessionId: "mine",
  mine: true,
  labellerFirstName: "Maya",
  labellerPhotoUrl: null,
  flags: null,
  videoSeconds: 3780,
  urgency: "express",
  dueAt: at(2),
  submittedAt: null,
  publishedAt: null,
  sentBack: null,
  ...over,
});

const theirs = (name: string, over: Partial<MineRow> = {}): MineRow =>
  mine({
    sessionId: undefined,
    mine: false,
    labellerFirstName: name,
    urgency: "standard",
    videoSeconds: 4680,
    ...over,
  });

export const MINE = {
  notOpened: mine({ given: true, dueAt: at(7), urgency: "standard" }),
  working: mine({
    flags: { resolved: 27, total: 41 },
    open: { amber: 3, grey: 11 },
  }),
  ready: mine({
    flags: { resolved: 37, total: 41 },
    open: { amber: 0, grey: 4 },
  }),
  sentBack: mine({
    flags: { left: 2 },
    open: { amber: 2, grey: 0 },
    dueAt: at(9),
    sentBack: {
      at: at(-2),
      note: "Set 2, game 5 has two points merged into one.",
    },
  }),
  published: mine({
    sessionId: "pub",
    publishedAt: at(-6),
    videoSeconds: 3420,
  }),
  checked: mine({
    sessionId: "chk",
    publishedAt: at(-26),
    checked: true,
    urgency: "standard",
    videoSeconds: 4100,
  }),
} satisfies Record<string, MineRow>;

const todo = (
  n: number,
  videoSeconds: number,
  due: number,
  urgency: LabellerTodoRow["urgency"] = "standard",
): LabellerTodoRow => ({
  jobId: `todo-${n}`,
  videoSeconds,
  urgency,
  dueAt: at(due),
  claimable: n <= 3,
  flags: null,
});

export const TODO: LabellerTodoRow[] = [
  todo(1, 4500, -1.5),
  todo(2, 3060, 5, "express"),
  todo(3, 5940, 17),
  todo(4, 4260, 19),
  todo(5, 5100, 22, "express"),
  todo(6, 3660, 30),
];

const OTHERS = [theirs("Lena"), theirs("Sam", { videoSeconds: 4320 })];
const PUBLISHED = [
  theirs("Lena", { publishedAt: at(-2), videoSeconds: 4860 }),
  MINE.published,
];

export const labellerBoard = (
  held: MineRow | null,
  over: Partial<LabellerBoard> = {},
): LabellerBoard => ({
  todo: TODO,
  inProgress: held ? [held, ...OTHERS] : OTHERS,
  published: PUBLISHED,
  submitted: [],
  holding: held !== null,
  ...over,
});

export const EMPTY_LABELLER: LabellerBoard = {
  todo: [],
  inProgress: [],
  published: [],
  submitted: [],
  holding: false,
};
