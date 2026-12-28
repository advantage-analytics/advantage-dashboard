import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

/**
 * Autocapture masks all text and attributes, so a click on the labeller board
 * reached PostHog as an anonymous DOM path. The 2026-11-20 UX report could
 * only name the "Assigned to you" row (rage-clicked) and the In-progress lane
 * (dead-clicked) by matching `nth-child` selectors against the source. Both
 * now carry a fixed `controlName`, which posthog-js reads past the mask.
 */

const read = (path: string) => readFileSync(path, "utf8");

/** `src` from the first `start` up to the next `end`. */
const between = (src: string, start: string, end: string) => {
  const from = src.slice(src.indexOf(start));
  return from.slice(0, from.indexOf(end));
};

test("the Assigned to you row names its click", () => {
  const src = read("src/components/label/assigned-sessions-list.tsx");
  expect(src).toContain('{...controlName("label_assigned_row")}');
});

test("every label board lane names clicks inside it from its fixed id", () => {
  const parts = read("src/components/label/board-parts.tsx");
  const section = between(parts, "export function Lane(", "</section>");
  expect(section).toContain('{...controlName(id.replace(/-/g, "_"))}');
  // The ids are source literals, never data, so the names cannot carry a
  // player or a team. The skeleton's come from its own fixed list of lanes.
  const src = read("src/components/label/label-board.tsx");
  for (const id of src.matchAll(/<Lane\s+id=\{?([^\s>]+)/g)) {
    expect(id[1]).toMatch(
      /^("label-board-[a-z-]+"|`label-loading-\$\{lane\}`\})$/,
    );
  }
});

/**
 * The console at /label/[sessionId]. The 2026-12-27 UX report counted 110
 * rage clicks and 20 dead clicks there in a day — on the film's Play overlay
 * and on the point rail's rows — and could name none of them past an
 * `nth-child` chain. Each control the labellers hit now carries a fixed name.
 */
const CONSOLE = "src/components/admin/labels";

test("the console film's click layer and Play overlay name their clicks", () => {
  const src = read(`${CONSOLE}/label-video.tsx`);
  expect(between(src, 'data-label-video-hit=""', "/>")).toContain(
    '{...controlName("label_video_frame")}',
  );
  expect(between(src, 'aria-label="Play"', "<span")).toContain(
    '{...controlName("label_video_play_overlay")}',
  );
});

test("every film transport control names its click with a fixed word", () => {
  const src = read(
    "src/components/dashboard/matches/match-detail/film/film-transport.tsx",
  );
  // Glyph spreads the name, and every Glyph must be given one (a required
  // prop, so typecheck refuses an unnamed one).
  expect(between(src, "function Glyph(", "</button>")).toContain(
    "{...controlName(control)}",
  );
  const names = [...src.matchAll(/control="([^"]+)"/g)].map((m) => m[1]);
  expect(names).toEqual(
    expect.arrayContaining([
      "film_play_pause",
      "film_previous_point",
      "film_next_point",
    ]),
  );
  for (const name of names) expect(name).toMatch(/^film_[a-z0-9_]+$/);
  expect(names.length).toBe(src.match(/<Glyph\b/g)?.length);
  for (const name of [
    "film_title_previous_point",
    "film_title_next_point",
    "film_playback_speed",
  ]) {
    expect(src).toContain(`{...controlName("${name}")}`);
  }
});

test("the point rail's rows and their buttons name their clicks by role", () => {
  const point = read(`${CONSOLE}/label-black-point-row.tsx`);
  for (const [marker, name] of [
    ['data-row="point"', "label_rail_point_row"],
    ['data-point-go=""', "label_rail_point_open"],
    ['data-check-row=""', "label_rail_point_check"],
  ]) {
    expect(between(point, marker, "onClick")).toContain(
      `{...controlName("${name}")}`,
    );
  }
  const shot = read(`${CONSOLE}/label-black-shot-row.tsx`);
  expect(between(shot, 'data-row="shot"', "onPointerDown")).toContain(
    '{...controlName("label_rail_shot_row")}',
  );
});

test("the console's Submit button and closing strip name their clicks", () => {
  const labelConsole = read(`${CONSOLE}/label-console.tsx`);
  expect(
    between(labelConsole, "const statusActions =", "const readyToPublish"),
  ).toContain('{...controlName("label_submit_session")}');
  const ready = read(`${CONSOLE}/label-error-marking.tsx`);
  // One button, two jobs: each has its own fixed name.
  const next = between(ready, 'data-ready-next=""', "onClick");
  expect(next).toContain('"label_ready_next_unchecked"');
  expect(next).toContain('"label_ready_mark_errors"');
});
