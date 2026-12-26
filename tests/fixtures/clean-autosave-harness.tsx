import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";

import type {
  SaveCleanMatchInput,
  SaveCleanMatchResult,
} from "@/app/dashboard/matches/(detail)/[matchId]/clean-save-actions";
import { CleanBar } from "@/components/dashboard/matches/match-detail/film/clean/clean-bar";
import { AfterLeftSave } from "@/components/dashboard/matches/match-detail/film/clean/left-save";
import { sourceKeysOf } from "@/components/dashboard/matches/match-detail/film/clean/clean-store";
import {
  useCleanAutosave,
  type SaveStatus,
} from "@/components/dashboard/matches/match-detail/film/clean/use-clean-autosave";
import {
  useCleanSession,
  type CleanSession,
} from "@/components/dashboard/matches/match-detail/film/clean/use-clean-session";
import type { MatchPoint } from "@/lib/data/match-points-server";
import { unpackAgainst } from "@/lib/services/labels/clean-save-wire";

/**
 * Check match's saving, for `clean-autosave.spec.ts`: the real session, timer
 * and bar over a stand-in for the server that keeps the match in
 * localStorage, refuses a save made from anything but what it holds, and can
 * be told to fail. `__sent` is every save it was asked for.
 */
interface Served {
  points: MatchPoint[];
  /** Ad scoring, as the match's format says. */
  ad?: boolean;
}
type Mode = "ok" | "down" | "lost" | "hold" | "unread" | "stats";

const stored = () => JSON.parse(localStorage.getItem("served")!) as Served;
let session: CleanSession;
let status: SaveStatus;
let mode: Mode = "ok";
/** How long the server takes. */
let takes = 50;
/** The match, read again, comes when `__arrive` says so. */
let late = false;
let arrive: () => void = () => {};
const sent: SaveCleanMatchInput[] = [];
let ended: unknown = null;
let leaveCheck: (closing?: boolean) => Promise<unknown> = async () => null;
let shutRoom: () => void = () => {};

async function save(text: string): Promise<SaveCleanMatchResult> {
  const input = JSON.parse(text) as SaveCleanMatchInput;
  sent.push(input);
  const ticked = new Set(
    input.rows.filter((row) => row.checkedAt).map((row) => row.id),
  );
  // The check itself is stored too (`self_cleaned`), as the server does.
  const made = session.points.map((point) => ({
    ...point,
    cleaned: ticked.has(point.id),
  }));
  await new Promise((done) => setTimeout(done, takes));
  if (mode === "down") throw new Error("down");
  const { points: now, ad = false } = stored();
  const landed =
    input.going?.unanswered !== undefined &&
    localStorage.getItem("wrote") ===
      JSON.stringify(unpackAgainst(input.going.unanswered, input.rows));
  if (input.sourceKey !== sourceKeysOf(now, ad).exact && !landed) {
    return { ok: false, error: "moved", code: "changed" };
  }
  localStorage.setItem("wrote", JSON.stringify(input.rows));
  localStorage.setItem(
    "served",
    JSON.stringify({ points: made, ad: input.adScoring }),
  );
  if (mode === "lost") throw new Error("no answer");
  if (mode === "unread") return { ok: true, changed: 1, statsRebuilt: true };
  return {
    ok: true,
    changed: 1,
    statsRebuilt: mode !== "stats",
    next: {
      sourceIds: made.map((p) => p.id),
      keys: sourceKeysOf(made, input.adScoring),
      opened: input.going?.opened ?? `backup-${sent.length}`,
      held:
        mode === "hold"
          ? [{ pointId: "p2", error: "Point p2 isn't saved." }]
          : [],
      putBack: mode === "hold" ? ["p2"] : [],
    },
  };
}

/** The match page: read when it is come to, and again on a refresh. */
function Page() {
  const [visit, setVisit] = useState<{
    served: Served;
    checking: boolean;
  } | null>(() => ({
    served: stored(),
    // Another tab, on the report.
    checking: sessionStorage.getItem("report") === null,
  }));
  const came = useRef(visit?.served ?? stored());
  const refresh = useCallback(() => {
    const read = () => setVisit((v) => v && { ...v, served: stored() });
    if (late) arrive = () => flushSync(read);
    else read();
  }, []);
  useLayoutEffect(() => {
    Object.assign(window, {
      __refresh: refresh,
      __unmount: () => flushSync(() => setVisit(null)),
      /** The browser's Back: the page as it was first read, not read again. */
      __restored: () =>
        flushSync(() => setVisit({ served: came.current, checking: true })),
      /** Back on the page, the check opened again (`checking`) or not. */
      __back: (how: string) =>
        flushSync(() =>
          setVisit({ served: stored(), checking: how === "checking" }),
        ),
      /** A bookmark: the same points, in a new list. */
      __bookmark: () =>
        flushSync(() =>
          setVisit(
            (v) =>
              v && {
                ...v,
                served: { ...v.served, points: [...v.served.points] },
              },
          ),
        ),
    });
  }, [refresh]);
  return visit ? (
    <AfterLeftSave matchId="m-auto" pending={<p>Reading the match</p>}>
      <Room {...visit} refresh={refresh} />
    </AfterLeftSave>
  ) : null;
}

function Room({
  served,
  checking,
  refresh,
}: {
  served: Served;
  checking: boolean;
  refresh: () => void;
}) {
  const [cleaning, setCleaning] = useState(checking);
  const now = useCleanSession(
    served.points,
    served.ad ?? false,
    "m-auto",
    undefined,
    false,
    null,
    undefined,
    localStorage.getItem("viewer") ?? "player",
  );
  // The ball calls are not in yet: what is left cannot be said.
  const [counted, setCounted] = useState(
    sessionStorage.getItem("counting") === null,
  );
  useLayoutEffect(() => {
    Object.assign(window, {
      __counted: () => flushSync(() => setCounted(true)),
    });
  }, []);
  const left = now.total - now.checked;
  const auto = useCleanAutosave({
    clean: now,
    matchId: "m-auto",
    save,
    cleaning,
    left: counted ? left : null,
    onAway: refresh,
  });
  useLayoutEffect(() => {
    session = now;
    status = auto.status;
    leaveCheck = async (closing) => {
      const result = await auto.leave(closing);
      if (!result.stay) setCleaning(false);
      return result;
    };
    shutRoom = () => {
      void auto.leave(true);
      setCleaning(false);
    };
  });
  return (
    <div style={{ width: 420, background: "#111" }}>
      <CleanBar
        words={left === 0 ? null : `${left} to check`}
        left={left}
        started
        pointOpen
        cleaning={cleaning}
        verified={false}
        status={auto.status}
        onGoTo={(id) => {
          document.body.dataset.went = id;
        }}
        onNext={() => {}}
        onStart={() => setCleaning(true)}
        onDone={() => {
          void leaveCheck().then((result) => {
            ended = result;
          });
        }}
      />
    </div>
  );
}

const root = createRoot(document.getElementById("root")!);
root.render(<Page />);

Object.assign(window, {
  __check: (id: string) => flushSync(() => session.setChecked(id, true)),
  __undo: () => flushSync(() => session.undo()),
  __mode: (next: Mode) => {
    mode = next;
  },
  __takes: (ms: string) => {
    takes = Number(ms);
  },
  __late: () => {
    late = true;
  },
  __arrive: () => {
    late = false;
    arrive();
  },
  /** The room is closed, whatever its last save says. */
  __close: () => {
    void leaveCheck(true).then((result) => {
      ended = result;
    });
  },
  /** As the film room closes: gone at once, its last save still going. */
  __shut: () => flushSync(() => shutRoom()),
  /** The points ticked in the match as stored. */
  __stored: () =>
    stored()
      .points.filter((point) => point.cleaned)
      .map((point) => point.id),
  __sent: () => sent,
  __state: () => ({
    status,
    checked: session.checked,
    canUndo: session.canUndo,
    unsaved: session.unsaved,
    adScoring: session.adScoring,
    opened: session.opened,
    ended,
  }),
  __elsewhere: () => {
    const { points } = stored();
    points[0] = { ...points[0], resultType: "Winner" };
    localStorage.setItem("served", JSON.stringify({ points }));
  },
  __scoring: () => flushSync(() => session.setAdScoring(true, null)),
});
