/**
 * The console's held saves, written (`held-writes.ts`): many edits in one
 * request. Each is the same write it would have been alone, under the same
 * gate and as its own step on the Undo journal, in the order they were made.
 * Only "who is signed in" is asked once for all of them; every row's session,
 * assignment and status is still read for every write, so a session submitted
 * or reassigned part-way is refused from that write on.
 *
 * One write failing does not stop the next. The console drew all of them
 * already, so what it reads back is the rows: the points these edits touched,
 * or every point of the session once one was refused.
 */
import { isUuid } from "@/lib/admin/validation";
import { readLabelPointsByIds } from "@/lib/data/labels-server";
import { readAllPages } from "@/lib/data/admin-range-read";
import type { AdminClient } from "@/lib/supabase/admin";
import { withLabelOp } from "@/lib/supabase/op-context";
import { idChunks } from "./chunks";
import { labellerShotPatchError } from "./edit";
import {
  defaultLabelWriteDependencies,
  editLabelPoint,
  editLabelShot,
  editLabelShots,
  type LabelPointEditResult,
  type LabelShotEditResult,
  type LabelWriteDependencies,
} from "./edit-session";
import {
  HELD_AT_ONCE,
  HELD_SWITCHED,
  isHeldWrite,
  type HeldWrite,
} from "./held-writes";
import { isStep } from "./held-operations";
import { actionOf, RUN_HELD } from "./held-operations-session";
import { defaultLabelActorDependencies } from "@/lib/services/programs/admin-guard";
import { requireLabelActorSharingSignIn } from "./label-actor";
import {
  markLabelPointChecked,
  unmarkLabelPointChecked,
  type LabelCheckedResult,
} from "./operations-session";
import type { LabelPoint } from "./session";

export type HeldWriteAnswer =
  | LabelShotEditResult
  | LabelShotEditResult[]
  | LabelPointEditResult
  | LabelCheckedResult
  /** A row operation's: its rows are in `HeldWritesAnswer`. */
  | { ok: true }
  | { error: string };

export interface HeldWritesAnswer {
  /** One per write, in order. */
  answers: HeldWriteAnswer[];
  /** The points these writes touched, whole, as they stand now. */
  changed?: LabelPoint[];
  /** Every point of the session instead: something was refused, or asked for. */
  points?: LabelPoint[];
}

const REFUSED = "Could not save that change.";

export interface HeldWritesDependencies {
  /** The gate and client every write is given; one sign-in check for all. */
  write: () => LabelWriteDependencies;
  /** One write as one undo step, `op` its id when the console made one. */
  asOp: <T>(action: string, run: () => Promise<T>, op?: string) => Promise<T>;
  /** Reads the rows back; absent in a spec that only looks at the answers. */
  readBack?: typeof readBack;
  /** Between two looks at a request that may still be running. */
  pause?: (ms: number) => Promise<void>;
}

const defaults: HeldWritesDependencies = {
  write: () => ({
    ...defaultLabelWriteDependencies,
    requireLabelActor: requireLabelActorSharingSignIn({
      ...defaultLabelActorDependencies,
      // Not a refusal: taken for one, the checks before the first write would
      // be skipped and an edit already made could be made again.
      onReadError: (message) => {
        throw new Error(message);
      },
    }),
  }),
  asOp: (action, run, op) =>
    withLabelOp(action, run, op ? { id: op, action } : null),
  readBack,
};

/** A write's name on the journal: its action, and which write it was. */
const filedAs = (action: string, { id }: HeldWrite): string =>
  id ? `${action} #${id.slice(0, 8)}` : action;
const FILED = / #([0-9a-f]{8})$/i;

/** How long a request that may still be running is given to write a row. */
const STILL_RUNNING_MS = 3_000;
/** Looks with no new row before it is taken to have stopped. */
const QUIET_LOOKS = 2;

/**
 * How many of `writes`, from the first, an earlier request already did: its
 * answer was lost, or the tab closed on it. They were written in this order, so
 * the last one on the journal answers for all before it, also one that changed
 * nothing and left no row. None of those is done again: an edit older than a
 * player switch would name the wrong player after it. (A change to the
 * session's own fields is: it is never on the journal, so nothing says whether
 * it was refused.)
 */
async function alreadyDone(
  db: AdminClient,
  sessionId: string,
  writes: readonly unknown[],
  pause: (ms: number) => Promise<void>,
): Promise<number> {
  const sent = writes.map((write) =>
    isHeldWrite(write) && write.again ? write : null,
  );
  const last = sent.findLastIndex((write) => write !== null);
  const ops = [...new Set(sent.flatMap((write) => write?.op ?? []))];
  if (last === -1 || ops.length === 0) return 0;
  let rows = -1;
  let quiet = 0;
  for (;;) {
    const filed = await readAllPages<{ action: string }>(
      db
        .from("label_row_history")
        .select("action")
        .eq("session_id", sessionId)
        .in("op_id", ops)
        .order("id"),
      "Could not read what was saved",
    );
    const ids = new Set(filed.map(({ action }) => FILED.exec(action)?.[1]));
    const done = sent.findLastIndex(
      (write) => write?.id !== undefined && ids.has(write.id.slice(0, 8)),
    );
    // All of it, or no more of it for a while: it is not running.
    quiet = filed.length === rows ? quiet + 1 : 0;
    if (done === last || quiet === QUIET_LOOKS) return done + 1;
    rows = filed.length;
    await pause(STILL_RUNNING_MS);
  }
}

/** Whether the match's players stand switched now. */
async function playersSwitched(
  db: AdminClient,
  sessionId: string,
): Promise<boolean> {
  const { data, error } = await db
    .from("label_sessions")
    .select("players_switched")
    .eq("id", sessionId)
    .maybeSingle<{ players_switched: boolean | null }>();
  if (error) throw new Error(error.message);
  return data?.players_switched === true;
}

/** The points `ops` touched, or all of them: each whole with its shots. */
async function readBack(
  db: AdminClient,
  sessionId: string,
  ops: readonly string[] | "all",
): Promise<LabelPoint[]> {
  if (ops === "all") {
    const rows = await readAllPages<{ id: string }>(
      db
        .from("label_points")
        .select("id")
        .eq("session_id", sessionId)
        .order("id"),
      "Could not read label points",
    );
    return readLabelPointsByIds(
      db,
      sessionId,
      rows.map((row) => row.id),
    );
  }
  const touched = await readAllPages<{
    tbl: string;
    row_id: string;
    was_in: string | null;
  }>(
    db
      .from("label_row_history")
      .select("tbl, row_id, was_in:old->>label_point_id")
      .eq("session_id", sessionId)
      .in("op_id", [...ops])
      .order("id"),
    "Could not read what was saved",
  );
  const shotIds = [
    ...new Set(
      touched.filter((r) => r.tbl === "label_shots").map((r) => r.row_id),
    ),
  ];
  const owners = await Promise.all(
    idChunks(shotIds).map((ids) =>
      db
        .from("label_shots")
        .select("label_point_id")
        .eq("session_id", sessionId)
        .in("id", ids)
        .returns<{ label_point_id: string }[]>(),
    ),
  );
  const pointIds = new Set(
    touched.flatMap((r) =>
      r.tbl === "label_points" ? [r.row_id] : r.was_in ? [r.was_in] : [],
    ),
  );
  for (const { data, error } of owners) {
    if (error) throw new Error(error.message);
    for (const row of data ?? []) pointIds.add(row.label_point_id);
  }
  return readLabelPointsByIds(db, sessionId, [...pointIds]);
}

/**
 * What `/label`'s own actions refuse before anything is read, whoever is
 * signed in: a batch with one such patch is refused whole (label/actions.ts).
 */
function labellerRefusal(write: HeldWrite): string | null {
  const patches =
    write.kind === "shot"
      ? [write.patch]
      : write.kind === "shots"
        ? write.writes.map((linked) => linked.patch)
        : [];
  return (
    patches
      .map((patch) => labellerShotPatchError(patch))
      .find((error) => error !== null) ?? null
  );
}

function save(
  write: HeldWrite,
  deps: LabelWriteDependencies,
  file: HeldWritesDependencies["asOp"],
): Promise<HeldWriteAnswer> {
  const asOp: typeof file = (action, run) =>
    file(filedAs(action, write), run, write.op);
  switch (write.kind) {
    case "shot":
      return asOp("Edit shot", () =>
        editLabelShot(write.shotId, write.patch, deps),
      );
    case "shots":
      return asOp("Edit shot", () => editLabelShots(write.writes, deps));
    case "point":
      return asOp("Edit point", () =>
        editLabelPoint(write.pointId, write.patch, deps),
      );
    case "checked":
      return write.value
        ? asOp("Check point", () => markLabelPointChecked(write.pointId, deps))
        : asOp("Uncheck point", () =>
            unmarkLabelPointChecked(write.pointId, deps),
          );
    case "op": {
      const { run } = RUN_HELD[write.name];
      return asOp(actionOf(write.name, write.args), async () => {
        const result = await run(write.args, deps);
        if ("error" in result) return { error: String(result.error) };
        // Part of it was written and the rest refused.
        if ("stopped" in result && result.stopped) {
          return { error: String(result.stopped) };
        }
        return { ok: true as const };
      });
    }
  }
}

/** Never throws for a write that failed. */
export async function saveHeldLabelWrites(
  writes: unknown,
  {
    labeller = false,
    sessionId,
    whole = false,
  }: {
    /** Sent from `/label`, which never writes an admin's fields. */
    labeller?: boolean;
    /** The console's session: the one whose rows it reads back. */
    sessionId?: unknown;
    /** Every row back, whatever these touched. */
    whole?: boolean;
  } = {},
  deps: HeldWritesDependencies = defaults,
): Promise<HeldWritesAnswer> {
  if (
    !Array.isArray(writes) ||
    writes.length === 0 ||
    writes.length > HELD_AT_ONCE
  ) {
    return { answers: [{ error: REFUSED }] };
  }
  const shared = deps.write();
  const session =
    typeof sessionId === "string" && isUuid(sessionId) ? sessionId : null;
  const reader =
    session !== null &&
    deps.readBack &&
    (await shared.requireLabelActor({ sessionId: session }))
      ? { session, read: deps.readBack, db: shared.createAdminClient() }
      : null;
  // All three throw when they cannot be read: nothing is written, and it is sent
  // again.
  const done = reader
    ? await alreadyDone(
        reader.db,
        reader.session,
        writes,
        deps.pause ?? ((ms) => new Promise((go) => setTimeout(go, ms))),
      )
    : 0;
  const made = writes.map((write) =>
    isHeldWrite(write) ? write.switched : undefined,
  );
  const switched =
    reader && made.some((side) => side !== undefined)
      ? await playersSwitched(reader.db, reader.session)
      : undefined;
  const answers: HeldWriteAnswer[] = [];
  for (const [i, write] of writes.entries()) {
    const ownFields =
      isHeldWrite(write) && write.kind === "op" && !isStep(write.name);
    if (i < done && !ownFields) {
      answers.push({ ok: true });
      continue;
    }
    if (!isHeldWrite(write)) {
      answers.push({ error: REFUSED });
      continue;
    }
    const refused =
      switched !== undefined && made[i] !== undefined && made[i] !== switched
        ? HELD_SWITCHED
        : labeller
          ? labellerRefusal(write)
          : null;
    if (refused) {
      answers.push(
        write.kind === "shots"
          ? write.writes.map(() => ({ error: refused }))
          : { error: refused },
      );
      continue;
    }
    try {
      answers.push(await save(write, shared, deps.asOp));
    } catch (err) {
      console.error("[labels:held] write threw", {
        kind: write.kind,
        message: err instanceof Error ? err.message : String(err),
      });
      answers.push({ error: REFUSED });
    }
  }
  if (!reader) return { answers };
  const failed = answers.flat().some((answer) => "error" in answer);
  try {
    // The session can have been taken from them while these were written.
    if (!(await shared.requireLabelActor({ sessionId: reader.session }))) {
      return { answers };
    }
    if (failed || whole || done > 0) {
      return {
        answers,
        points: await reader.read(reader.db, reader.session, "all"),
      };
    }
    const ops = writes.flatMap((write: HeldWrite) => write.op ?? []);
    return {
      answers,
      changed: await reader.read(reader.db, reader.session, [...new Set(ops)]),
    };
  } catch (err) {
    // The writes stand; the console asks for every row with its next request.
    console.error("[labels:held] read-back failed", {
      message: err instanceof Error ? err.message : String(err),
    });
    return { answers };
  }
}
