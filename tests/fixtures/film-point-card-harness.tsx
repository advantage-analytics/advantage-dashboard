import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { MatchDataProvider } from "@/components/dashboard/matches/match-data-provider";
import { FilmFilterStrip } from "@/components/dashboard/matches/match-detail/film/film-filter-strip";
import {
  INERT_FILM_LIST_FILTERS,
  type FilmListFilters,
} from "@/components/dashboard/matches/match-detail/film/film-list-filters";
import {
  FilmPointCard,
  type NotesThread,
} from "@/components/dashboard/matches/match-detail/film/film-point-card";
import { FilmReadOnlyContext } from "@/components/dashboard/matches/match-detail/film/film-read-only";
import {
  isCoverUp,
  useCoverRequest,
} from "@/components/dashboard/matches/match-detail/film/use-cover-request";
import { MatchFiltersProvider } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import {
  MatchReportProvider,
  useOptionalMatchReport,
} from "@/components/dashboard/matches/match-detail/match-report-context";
import {
  PlaylistNotesProvider,
  usePlaylistNotes,
} from "@/components/dashboard/matches/playlist-notes-context";
import { WorkspaceProvider } from "@/components/dashboard/workspace-provider";
import type { Workspace, WorkspaceContextValue } from "@/lib/workspace/types";
import { MatchPlaylistsProvider } from "@/components/dashboard/matches/match-playlists-context";
import { DEFAULT_BANDS } from "@/lib/data/viz-bands";
import type { Match } from "@/lib/data/types";
import type { MatchPlaylist } from "@/lib/data/match-playlists-logic";
import type { NoteAuthor, PointNote } from "@/lib/data/point-notes";

import { MATCH } from "./approach-points";
import {
  seedPlaylistPeople,
  seedPlaylistRows,
} from "./match-playlists-client-browser-mock";

/**
 * The Video tab's real "This point" card under the real report, playlists and
 * playlist-notes providers, beside the real filter strip — with the cover
 * asked for by the same `useCoverRequest` the film tab runs.
 * `@/lib/supabase/client` is aliased to the playlists mock (every write waits
 * for `window.__playlistsSettle`).
 *
 * `?state=thread|empty|long|loading|error` — the point's notes (default
 * thread). `?role=player` a team player (default a coach, who wrote every
 * playlist's message). `?pl=<id>` opens a playlist through the report's own
 * `?pl=`: `pl-noted` (a message, 4 points), `pl-long` (longer than its
 * box), `pl-blank` (nothing written, 4 points), `pl-empty` (nothing
 * written, no points). `?playing=0` starts before any point.
 * `window.__playPoint(id | null)` moves the playhead. `?opened=1` opens the
 * playlist as the film tab does: its first point cued, the cover asked for.
 * `?photo=1` gives the coach a photo. `?peopleFail=1` refuses the names.
 */

const params = new URLSearchParams(window.location.search);
const role = params.get("role") === "player" ? "player" : "coach";
const state = params.get("state") ?? "thread";
const startPlaying = params.get("playing") !== "0";

const MATCH_ID = "card-match";
const points = MATCH.map((point, i) => ({ ...point, pointNumber: i + 1 }));

const COACH = "coach-1";
const PLAYER = "player-2";
const viewerId = role === "player" ? PLAYER : COACH;

const match = {
  id: MATCH_ID,
  programId: "team-1",
  tournamentName: "Test match",
  date: "2026-09-23",
  matchType: "Singles",
  player1: { name: "Avery Kim", school: "West" },
  player2: { name: "Blake Rivera", school: "East" },
  isUserPlayer1: true,
  viewerIsYou: true,
  score: {
    sets: [{ player1: 6, player2: 4 }],
    winner: "player1",
    finalScore: "6-4",
  },
} as Match;

const at = "2026-12-01T12:00:00.000Z";
const NOTE_TEXT =
  "Watch how early you take the backhand when you hit through the middle.";
const LONG_IDEA = Array.from({ length: 8 }, () => NOTE_TEXT).join("\n\n");
const playlist = (
  id: string,
  name: string,
  note: string | null,
  count: number,
): MatchPlaylist => ({
  id,
  matchId: MATCH_ID,
  name,
  note,
  visibleToPlayers: true,
  createdBy: COACH,
  createdAt: at,
  updatedAt: at,
  pointIds: points.slice(0, count).map((p) => p.id),
});
const PLAYLISTS: MatchPlaylist[] = [
  playlist("pl-noted", "Backhand through the middle", NOTE_TEXT, 4),
  playlist("pl-blank", "Second-serve returns", null, 4),
  playlist("pl-long", "Return depth", LONG_IDEA, 4),
  playlist("pl-empty", "Net approaches", null, 0),
];
seedPlaylistRows(
  PLAYLISTS.map((p) => ({
    id: p.id,
    match_id: MATCH_ID,
    name: p.name,
    note: p.note,
    note_by: p.note === null ? null : COACH,
    note_at: p.note === null ? null : at,
    visible_to_players: p.visibleToPlayers,
    created_by: p.createdBy,
    created_at: at,
    updated_at: at,
  })),
);

const STAFF = "staff-3";
seedPlaylistPeople({
  people: [
    [COACH, "Gia Revelli", "coach"],
    [PLAYER, "Jordan Avery", "player"],
    [STAFF, "Dana Reid", "staff"],
  ].map(([user_id, display_name, role]) => ({
    user_id,
    display_name,
    role,
    avatar_path: null,
  })),
  readers: [
    [role === "player" ? COACH : PLAYER, "Jordan Avery"],
    [STAFF, "Dana Reid"],
  ].map(([user_id, display_name]) => ({
    point_id: points[3].id,
    user_id,
    display_name,
    avatar_path: null,
  })),
});
window.__peopleFail = params.get("peopleFail") === "1";

// `?from=`: the team's match opened from the viewer's "personal" workspace, or
// from "team-2", where they are the coach; from "outside", they coach only
// that one and are not on the match's team at all.
const from = params.get("from");
const WORKSPACE = {
  active: { id: "team-1", kind: "team", name: "Test team", mark: "TT" },
  available: from
    ? [
        {
          id: from === "outside" ? "team-2" : "team-1",
          kind: "team",
          role,
        } as Workspace,
      ]
    : [],
  viewer: {
    id: viewerId,
    name: role === "player" ? "Jordan Avery" : "Gia Revelli",
    initials: role === "player" ? "JA" : "GR",
    avatarUrl: null,
  },
} as unknown as WorkspaceContextValue;

const point = points[3];
const AUTHORS = new Map<string, NoteAuthor>([
  [
    COACH,
    {
      name: "Gia Revelli",
      initials: "GR",
      avatarUrl:
        params.get("photo") === "1"
          ? "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
          : null,
    },
  ],
  [PLAYER, { name: "Jordan Avery", initials: "JA", avatarUrl: null }],
]);
const note = (n: number, authorId: string, body: string): PointNote => ({
  id: `note-${n}`,
  pointId: point.id,
  authorId,
  body,
  createdAt: `2026-11-${String(20 + n).padStart(2, "0")}T12:00:00.000Z`,
  editedAt: null,
});
const THREAD = [
  note(1, COACH, "Early, flat, through the middle. This is the one to copy."),
  note(2, PLAYER, "I can see it. On the next one I’m a step late."),
];
const LONG = [
  note(1, COACH, "Watch the take-back here."),
  note(2, PLAYER, "Too long?"),
  note(3, COACH, "A touch. Start it as the ball crosses the net."),
  note(4, PLAYER, "Same on the next one?"),
  note(5, COACH, "Yes, and the one after."),
  note(6, COACH, "Turn your shoulders as the ball crosses the net."),
  note(7, PLAYER, "Got it. Will film a few tomorrow."),
];

declare global {
  interface Window {
    __playPoint: (id: string | null) => void;
    __cardPointId: string;
    __firstPointId: string;
    __otherPointId: string;
    __notesSent: string[];
    __notesResent: string[];
    __notesRetried: number;
  }
}
window.__cardPointId = point.id;
window.__firstPointId = points[0].id;
window.__otherPointId = points[2].id;
window.__notesSent = [];
window.__notesResent = [];
window.__notesRetried = 0;

// `?idea=` is All points' cover: written by the coach, or empty.
const MAIN_IDEA = !params.has("idea")
  ? undefined
  : params.get("idea")
    ? { body: params.get("idea")!, writtenBy: "coach-1" }
    : null;

function Host() {
  const openPlaylist = useOptionalMatchReport()?.state.openPlaylist ?? null;
  const ref = useRef<HTMLDivElement>(null);
  const [playingId, setPlayingId] = useState<string | null>(
    startPlaying ? point.id : null,
  );
  useEffect(() => {
    window.__playPoint = setPlayingId;
  }, []);
  const [notes, setNotes] = useState<PointNote[]>(
    state === "long" ? LONG : state === "thread" ? THREAD : [],
  );

  const ask = useCoverRequest();
  const chat = usePlaylistNotes();
  const loadReaders = chat?.loadReaders;
  useEffect(() => loadReaders?.(), [loadReaders]);
  // `?opened=1`: the film tab's open, as `film-tab.tsx` makes it — the
  // playlist's first point cued and the card asked for the cover over it.
  const opened = params.get("opened") === "1";
  useEffect(() => {
    if (!opened || !openPlaylist) return;
    const firstId =
      points.find((p) => openPlaylist.pointIds.includes(p.id))?.id ?? null;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPlayingId(firstId);
    ask.showFor(openPlaylist.id, firstId);
    // Once, on arrival: the harness's stand-in for opening the playlist.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const walk = openPlaylist
    ? points.filter((p) => openPlaylist.pointIds.includes(p.id))
    : points;
  const playing = points.find((p) => p.id === playingId) ?? null;

  const filmFilters = useMemo<FilmListFilters>(
    () => ({
      ...INERT_FILM_LIST_FILTERS,
      playlist: openPlaylist
        ? {
            id: openPlaylist.id,
            name: openPlaylist.name,
            pointIds: openPlaylist.pointIds,
          }
        : null,
    }),
    [openPlaylist],
  );

  const thread: NotesThread | undefined = playing
    ? {
        status:
          state === "loading"
            ? "loading"
            : state === "error"
              ? "error"
              : "ready",
        notes: notes.filter((n) => n.pointId === playing.id),
        authors: AUTHORS,
        viewerId,
        // "fail" is refused; everything else is saved at once.
        onSend: (body) => {
          window.__notesSent.push(body);
          setNotes((prev) => [
            ...prev,
            {
              id: `sent-${prev.length}`,
              pointId: playing.id,
              authorId: viewerId,
              body,
              createdAt: new Date().toISOString(),
              editedAt: null,
              delivery: body === "fail" ? "failed" : "sent",
            },
          ]);
        },
        onResend: (note) => {
          window.__notesResent.push(note.body);
        },
        deletesAny: role !== "player",
        readers: chat?.pointReaders.get(playing.id),
        onDelete: (note) =>
          setNotes((prev) => prev.filter((n) => n.id !== note.id)),
        onRetry: () => {
          window.__notesRetried += 1;
        },
      }
    : undefined;

  return (
    <div ref={ref} className="flex w-[808px] flex-col gap-4 p-6">
      <FilmFilterStrip
        filmFilters={filmFilters}
        names={{ you: "Kim", opponent: "Rivera" }}
        shown={walk.length}
        total={points.length}
      />
      {/* Side by side in the film tab the card fills the row's height; a
          fixed height stands in for it, so the thread scrolls inside. */}
      <div className="@container flex h-[380px] flex-col">
        <div className="flex min-h-0 flex-1 flex-col @min-[720px]:flex-row">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <FilmPointCard
              point={playing}
              matchId={MATCH_ID}
              onToggleSaved={() => {}}
              canCopyLink
              onGoToFirst={
                walk.length > 0
                  ? () => {
                      ask.clear();
                      setPlayingId(walk[0].id);
                    }
                  : undefined
              }
              onPlayFirst={
                walk.length > 0
                  ? () => {
                      ask.clear();
                      setPlayingId(walk[0].id);
                    }
                  : undefined
              }
              notes={thread}
              coverUp={isCoverUp({
                request: ask.request,
                openPlaylistId: openPlaylist?.id ?? null,
                activePointId: playingId,
                allPoints: params.has("idea") ? "open" : "none",
              })}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <WorkspaceProvider value={WORKSPACE}>
    <MatchDataProvider match={match} statsResult={null} points={points}>
      <MatchPlaylistsProvider
        matchId={MATCH_ID}
        playlists={PLAYLISTS}
        mainIdea={MAIN_IDEA}
      >
        <PlaylistNotesProvider matchId={MATCH_ID}>
          <MatchFiltersProvider>
            <MatchReportProvider
              matchId={MATCH_ID}
              summary={null}
              isDerived={false}
              statsPublished={false}
              hasPlayableVideo
              savedViews={[]}
              workspaceRole={
                from === "personal" ? "owner" : from ? "coach" : role
              }
              workspaceKind={from === "personal" ? "personal" : "team"}
              workspaceName="Test team"
              bandSettings={DEFAULT_BANDS}
              canEditBands={role !== "player"}
              unit="m"
              recordView={false}
              readOnly={false}
            >
              <FilmReadOnlyContext value={false}>
                <Host />
              </FilmReadOnlyContext>
            </MatchReportProvider>
          </MatchFiltersProvider>
        </PlaylistNotesProvider>
      </MatchPlaylistsProvider>
    </MatchDataProvider>
  </WorkspaceProvider>,
);
