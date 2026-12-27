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

test("the Assigned to you row names its click", () => {
  const src = read("src/components/label/assigned-sessions-list.tsx");
  expect(src).toContain('{...controlName("label_assigned_row")}');
});

test("every label board lane names clicks inside it from its fixed id", () => {
  const parts = read("src/components/label/board-parts.tsx");
  const lane = parts.slice(parts.indexOf("export function Lane("));
  const section = lane.slice(0, lane.indexOf("</section>"));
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
  const hit = src.slice(src.indexOf('data-label-video-hit=""'));
  expect(hit.slice(0, hit.indexOf("/>"))).toContain(
    '{...controlName("label_video_frame")}',
  );
  const overlay = src.slice(src.indexOf('aria-label="Play"') - 200);
  expect(overlay.slice(0, overlay.indexOf("<span"))).toContain(
    '{...controlName("label_video_play_overlay")}',
  );
});

test("every film transport control names its click with a fixed word", () => {
  const src = read(
    "src/components/dashboard/matches/match-detail/film/film-transport.tsx",
  );
  // Glyph spreads the name, and every Glyph must be given one (a required
  // prop, so typecheck refuses an unnamed one).
  const glyph = src.slice(src.indexOf("function Glyph("));
  expect(glyph.slice(0, glyph.indexOf("</button>"))).toContain(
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
    const from = point.slice(point.indexOf(marker));
    expect(from.slice(0, from.indexOf("onClick"))).toContain(
      `{...controlName("${name}")}`,
    );
  }
  const shot = read(`${CONSOLE}/label-black-shot-row.tsx`);
  const row = shot.slice(shot.indexOf('data-row="shot"'));
  expect(row.slice(0, row.indexOf("onPointerDown"))).toContain(
    '{...controlName("label_rail_shot_row")}',
  );
});

test("the console's Submit buttons name their clicks", () => {
  const labelConsole = read(`${CONSOLE}/label-console.tsx`);
  const status = labelConsole.slice(
    labelConsole.indexOf("const statusActions ="),
  );
  expect(status.slice(0, status.indexOf("const readyToPublish"))).toContain(
    '{...controlName("label_submit_session")}',
  );
  const ready = read(`${CONSOLE}/label-error-marking.tsx`);
  const publish = ready.slice(ready.indexOf('data-ready-publish=""'));
  expect(publish.slice(0, publish.indexOf("onClick"))).toContain(
    '{...controlName("label_ready_submit_session")}',
  );
});
