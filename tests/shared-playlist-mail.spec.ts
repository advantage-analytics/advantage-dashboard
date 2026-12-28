import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";

import { playlistSharedEmail, type EmailMessage } from "@/lib/services/email";
import { sendSharedPlaylistMail } from "@/lib/services/notifications/shared-playlist-mail";

/** The "shared a playlist" email: its words, and one per match per player. */

test.beforeAll(() => {
  process.env.NEXT_PUBLIC_SITE_URL = "https://app.example.test";
});

const INPUT = {
  to: "player@example.test",
  matchId: "m1",
  playlistId: "p1",
  playlistNames: ["Break points"],
  pointCount: 13,
  sharerName: "Dana Reid",
  opponentName: "Sam Ellis",
  matchDate: "2026-09-19T00:00:00+00:00",
};

test("one playlist: who, what, which match, and a button that opens it", () => {
  const mail = playlistSharedEmail(INPUT);
  expect(mail.subject).toBe("Dana Reid shared a playlist with you");
  expect(mail.text).toContain(
    "Break points has 13 points from your match against Sam Ellis on September 19",
  );
  expect(mail.text).toContain("/dashboard/matches/m1?tab=film&pl=p1");
  expect(mail.html).toContain("Watch the playlist");
  expect(mail.text).toContain("Email me when a coach shares a playlist");
});

test("several playlists make one email that names them all", () => {
  const mail = playlistSharedEmail({
    ...INPUT,
    playlistNames: ["Break points", "Second serves", "Net"],
  });
  expect(mail.subject).toBe("Dana Reid shared 3 playlists with you");
  expect(mail.text).toContain("Break points, Second serves, and Net are from");
});

test("no name and one point still read as sentences", () => {
  const mail = playlistSharedEmail({
    ...INPUT,
    sharerName: null,
    pointCount: 1,
    matchDate: null,
  });
  expect(mail.subject).toBe("Your coach shared a playlist with you");
  expect(mail.text).toContain("has 1 point from your match against Sam Ellis.");
});

test("a lost claim sends nothing; a won one sends once", async () => {
  const row = {
    match_id: "m1",
    email: "a@example.test",
    playlist_id: "p1",
    playlist_names: ["Break points"],
    point_count: 2,
    sharer_name: "Dana Reid",
    opponent_name: "Sam Ellis",
    match_date: null,
  };
  const db = {
    rpc: async () => ({
      data: [
        { ...row, user_id: "u1" },
        { ...row, user_id: "u2" },
      ],
      error: null,
    }),
  } as unknown as SupabaseClient;
  const claims: string[] = [];
  const sent: EmailMessage[] = [];
  const result = await sendSharedPlaylistMail(db, {
    claim: async (key) => {
      claims.push(key);
      return key.endsWith("u2");
    },
    send: async (message) => {
      sent.push(message);
      return { ok: true };
    },
  });
  expect(claims).toEqual(["playlist_shared:m1:u1", "playlist_shared:m1:u2"]);
  expect(sent).toHaveLength(1);
  expect(result).toEqual({ due: 2, sent: 1 });
});
