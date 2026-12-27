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
import { HELD_AT_ONCE, isHeldWrite, type HeldWrite } from "./held-writes";
import { actionOf, RUN_HELD } from "./held-operations-session";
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
}

const defaults: HeldWritesDependencies = {
  write: () => ({
    ...defaultLabelWriteDependencies,
    requireLabelActor: requireLabelActorSharingSignIn(),
  }),
  asOp: (action, run, op) =>
    withLabelOp(action, run, op ? { id: op, action } : null),
  readBack,
};

/** The row ids an operation was asked about, its session's aside. */
function rowIdsIn(args: readonly unknown[], sessionId: string): string[] {
  return args
    .flat()
    .filter(
      (arg): arg is string =>
        typeof arg === "string" && isUuid(arg) && arg !== sessionId,
    );
}

/**
 * Whether this operation is on the session's journal already: its request came
 * before, and only the answer was lost. A step can hold several operations
 * (one Undo for all), so it is this one's name and rows that are looked for.
 */
async function alreadyWritten(
  db: AdminClient,
  sessionId: string,
  op: string,
  action: string,
  rowIds: readonly string[],
): Promise<boolean> {
  const query = db
    .from("label_row_history")
    .select("id")
    .eq("session_id", sessionId)
    .eq("op_id", op)
    .eq("action", action);
  const { data } = await (
    rowIds.length > 0 ? query.in("row_id", rowIds.slice(0, 100)) : query
  ).limit(1);
  return (data?.length ?? 0) > 0;
}

/** The points `ops` touched, or all of them: each whole with its shots. */
export async function readBack(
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
  const asOp: typeof file = (action, run) => file(action, run, write.op);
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
  const answers: HeldWriteAnswer[] = [];
  for (const write of writes) {
    if (!isHeldWrite(write)) {
      answers.push({ error: REFUSED });
      continue;
    }
    const refused = labeller ? labellerRefusal(write) : null;
    if (refused) {
      answers.push(
        write.kind === "shots"
          ? write.writes.map(() => ({ error: refused }))
          : { error: refused },
      );
      continue;
    }
    try {
      // A plain edit writes the same values twice; a combine or a switch done
      // twice is another one.
      if (
        reader &&
        write.kind === "op" &&
        write.op &&
        (await alreadyWritten(
          reader.db,
          reader.session,
          write.op,
          actionOf(write.name, write.args),
          rowIdsIn(write.args, reader.session),
        ))
      ) {
        answers.push({ ok: true });
        continue;
      }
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
    if (failed || whole) {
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
