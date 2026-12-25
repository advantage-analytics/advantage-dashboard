import { useState } from "react";
import { createRoot } from "react-dom/client";

import {
  MatchPlaylistsProvider,
  useMatchPlaylists,
} from "@/components/dashboard/matches/match-playlists-context";
import type { MatchPlaylist } from "@/lib/data/match-playlists-logic";

import { seedPlaylistRows } from "./match-playlists-client-browser-mock";

/**
 * T4: mounts the real `MatchPlaylistsProvider` twice — once with no
 * playlists, once with one — under a probe that prints the list and calls
 * each write. `@/lib/supabase/client` is aliased to
 * `match-playlists-client-browser-mock.ts`, which holds every write until the
 * spec settles it, so the spec can read the list mid-flight and after.
 */

const MATCH_ID = "playlists-match";

const SEEDED: MatchPlaylist = {
  id: "pl-1",
  matchId: MATCH_ID,
  name: "Break points",
  note: null,
  visibleToPlayers: false,
  createdBy: "viewer-1",
  createdAt: "2026-12-01T12:00:00.000Z",
  updatedAt: "2026-12-01T12:00:00.000Z",
  pointIds: ["p1"],
};

seedPlaylistRows([
  {
    id: SEEDED.id,
    match_id: MATCH_ID,
    name: SEEDED.name,
    note: null,
    visible_to_players: false,
    created_by: "viewer-1",
    created_at: SEEDED.createdAt,
    updated_at: SEEDED.updatedAt,
  },
]);

const MAIN_IDEA = { body: "Move up.", writtenBy: "coach-1" };

function Probe() {
  const ctx = useMatchPlaylists();
  const [last, setLast] = useState("none");

  const call =
    (label: string, write: () => Promise<{ ok: boolean }>) => async () => {
      setLast(`${label}:waiting`);
      const result = await write();
      setLast(`${label}:${result.ok ? "ok" : "refused"}`);
    };

  return (
    <div>
      <p data-testid="count">{ctx.playlists.length}</p>
      <p data-testid="last">{last}</p>
      <p data-testid="idea">
        {ctx.mainIdea === undefined
          ? "unread"
          : ctx.mainIdea
            ? `${ctx.mainIdea.body} (${ctx.mainIdea.writtenBy})`
            : "none"}
      </p>
      <button
        onClick={call("idea", () => ctx.setMainIdea(" Go deep. ", "viewer-1"))}
      >
        idea-write
      </button>
      <button onClick={call("idea", () => ctx.setMainIdea(""))}>
        idea-clear
      </button>
      <ul>
        {ctx.playlists.map((p) => (
          <li
            key={p.id}
            data-testid="playlist"
            data-id={p.id}
            data-visible={String(p.visibleToPlayers)}
            data-points={p.pointIds.join(",")}
          >
            {p.name}
          </li>
        ))}
      </ul>
      <button
        onClick={call("create", () => ctx.createPlaylist("  Second   serves "))}
      >
        create
      </button>
      <button
        onClick={call("rename", () => ctx.renamePlaylist("pl-1", "Big points"))}
      >
        rename-big
      </button>
      <button
        onClick={call("rename", () => ctx.renamePlaylist("pl-1", "Nope"))}
      >
        rename-nope
      </button>
      <button
        onClick={call("visible", () => ctx.setPlaylistVisibility("pl-1", true))}
      >
        show
      </button>
      <button onClick={call("delete", () => ctx.deletePlaylist("pl-1"))}>
        delete-pl-1
      </button>
      <button
        onClick={call("add", () =>
          ctx.addPlaylistPoints("pl-1", ["p1", "p2", "p3"]),
        )}
      >
        add-points
      </button>
      <button
        onClick={call("remove", () => ctx.removePlaylistPoint("pl-1", "p1"))}
      >
        remove-point
      </button>
    </div>
  );
}

function mount(containerId: string, playlists: MatchPlaylist[] | undefined) {
  createRoot(document.getElementById(containerId)!).render(
    <MatchPlaylistsProvider
      matchId={MATCH_ID}
      playlists={playlists}
      mainIdea={playlists?.length ? MAIN_IDEA : undefined}
    >
      <Probe />
    </MatchPlaylistsProvider>,
  );
}

mount("empty-root", []);
mount("seeded-root", [SEEDED]);

document.documentElement.dataset.hydrated = "true";
