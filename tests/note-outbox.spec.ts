import { expect, test } from "@playwright/test";

import {
  noteAnswered,
  noteLoaded,
  noteSending,
  noteSettled,
  type NoteDelivery,
} from "@/lib/data/note-outbox";

/**
 * A note shows the moment it is sent (`note-outbox.ts`): on its way, then the
 * saved row in the same place, or its own words kept with "Try again".
 */
interface Note {
  id: string;
  body: string;
  delivery?: NoteDelivery;
  clientKey?: string;
}
const old: Note = { id: "a", body: "Old" };
const mine: Note = { id: "sending-1", body: "New" };
const saved: Note = { id: "b", body: "New" };

test("sent, saved, settled: one note, in one place, under one key", () => {
  const sending = noteSending([old], mine);
  expect(sending).toEqual([old, { ...mine, delivery: "sending" }]);
  const answered = noteAnswered(sending, "sending-1", saved);
  expect(answered).toEqual([
    old,
    { ...saved, delivery: "sent", clientKey: "sending-1" },
  ]);
  expect(noteSettled(answered, "sending-1")[1].delivery).toBeUndefined();
});

test("refused: the words stay, and a retry sends them from where they are", () => {
  const failed = noteAnswered(noteSending([], mine), "sending-1", null);
  expect(failed).toEqual([{ ...mine, delivery: "failed" }]);
  const later = noteSending(failed, { id: "sending-2", body: "After" });
  const again = noteSending(later, failed[0]);
  expect(again.map((n) => [n.id, n.delivery])).toEqual([
    ["sending-1", "sending"],
    ["sending-2", "sending"],
  ]);
});

test("a read finishing while a note is on its way loses and doubles nothing", () => {
  const sending = noteSending([], mine);
  // The read came back without it.
  expect(noteLoaded(sending, [old]).map((n) => n.id)).toEqual([
    "a",
    "sending-1",
  ]);
  // The read already holds it: the answer keeps one of the two.
  const both = noteLoaded(sending, [old, saved]);
  expect(noteAnswered(both, "sending-1", saved).map((n) => n.id)).toEqual([
    "a",
    "b",
  ]);
  // What an earlier read brought is replaced, not added to.
  expect(noteLoaded([old], [old, saved])).toEqual([old, saved]);
});
