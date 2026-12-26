/**
 * The console's held saves, written (`held-writes.ts`): many plain edits in
 * one request. Each is the same write it would have been alone, under the same
 * gate and as its own step on the Undo journal, in the order they were made.
 * Only "who is signed in" is asked once for all of them; every row's session,
 * assignment and status is still read for every write, so a session submitted
 * or reassigned part-way is refused from that write on.
 *
 * One write failing does not stop the next: each edit stands alone in the
 * console, which puts back only the one that was refused.
 */
import { withLabelOp } from "@/lib/supabase/op-context";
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
import { requireLabelActorSharingSignIn } from "./label-actor";
import {
  markLabelPointChecked,
  unmarkLabelPointChecked,
  type LabelCheckedResult,
} from "./operations-session";

export type HeldWriteAnswer =
  | LabelShotEditResult
  | LabelShotEditResult[]
  | LabelPointEditResult
  | LabelCheckedResult;

const REFUSED = "Could not save that change.";

export interface HeldWritesDependencies {
  /** The gate and client every write is given; one sign-in check for all. */
  write: () => LabelWriteDependencies;
  /** One write as one undo step. */
  asOp: <T>(action: string, run: () => Promise<T>) => Promise<T>;
}

const defaults: HeldWritesDependencies = {
  write: () => ({
    ...defaultLabelWriteDependencies,
    requireLabelActor: requireLabelActorSharingSignIn(),
  }),
  asOp: withLabelOp,
};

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
  asOp: HeldWritesDependencies["asOp"],
): Promise<HeldWriteAnswer> {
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
  }
}

/** One answer per write, in order. Never throws for a write that failed. */
export async function saveHeldLabelWrites(
  writes: unknown,
  /** `labeller`: sent from `/label`, which never writes an admin's fields. */
  { labeller = false }: { labeller?: boolean } = {},
  deps: HeldWritesDependencies = defaults,
): Promise<HeldWriteAnswer[]> {
  if (
    !Array.isArray(writes) ||
    writes.length === 0 ||
    writes.length > HELD_AT_ONCE
  ) {
    return [{ error: REFUSED }];
  }
  const shared = deps.write();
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
      answers.push(await save(write, shared, deps.asOp));
    } catch (err) {
      console.error("[labels:held] write threw", {
        kind: write.kind,
        message: err instanceof Error ? err.message : String(err),
      });
      answers.push({ error: REFUSED });
    }
  }
  return answers;
}
