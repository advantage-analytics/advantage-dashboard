import { expect, test } from "@playwright/test";
import type { CaptureResult } from "posthog-js";

import { dropUnfixableNoise } from "../src/lib/posthog-noise";

/**
 * The posthog-js `before_send` filter in instrumentation-client.ts drops the
 * Microsoft link-scanner rejection (PostHog issue 01a10378) and the browser's
 * ResizeObserver loop notices (PostHog issue 01a1768a), a link scanner's
 * failed chunk loads (PostHog issue 01a1cc8b), the stackless cross-origin
 * "Script error." (PostHog issue 01a23f28), an error thrown from injected
 * `<anonymous>` code alone (PostHog issue 01a25c94), and nothing else.
 */

function exception(value: string, type = "UnhandledRejection"): CaptureResult {
  return {
    uuid: "00000000-0000-0000-0000-000000000000",
    event: "$exception",
    properties: { $exception_list: [{ type, value }] },
  } as CaptureResult;
}

test("drops the link-scanner rejection", () => {
  const event = exception(
    "Non-Error promise rejection captured with value: Object Not Found Matching Id:1, MethodName:update, ParamCount:4",
  );
  expect(dropUnfixableNoise(event)).toBeNull();
});

test("drops the ResizeObserver loop notices", () => {
  for (const value of [
    "ResizeObserver loop completed with undelivered notifications.",
    "ResizeObserver loop limit exceeded",
  ]) {
    expect(dropUnfixableNoise(exception(value, "Error"))).toBeNull();
  }
});

test("keeps real errors that only mention ResizeObserver", () => {
  for (const value of [
    "ResizeObserver is not defined",
    "Uncaught ResizeObserver loop limit exceeded in chart",
    "Failed to construct 'ResizeObserver': 1 argument required",
  ]) {
    const event = exception(value, "TypeError");
    expect(dropUnfixableNoise(event)).toBe(event);
  }
});

test("keeps real exceptions", () => {
  const event = exception("Cannot read properties of undefined", "TypeError");
  expect(dropUnfixableNoise(event)).toBe(event);
});

test("keeps non-exception events and a null event", () => {
  const pageview = {
    uuid: "00000000-0000-0000-0000-000000000001",
    event: "$pageview",
    properties: {
      $exception_list: [
        { value: "Object Not Found Matching Id:1, MethodName:update" },
      ],
    },
  } as CaptureResult;
  expect(dropUnfixableNoise(pageview)).toBe(pageview);
  expect(dropUnfixableNoise(null)).toBeNull();
});

function chunkLoad(
  screen: [number, number],
  viewport: [number, number],
  device = "Desktop",
  pathname = "/m/3f9c2a7e",
  identified = false,
) {
  const event = exception(
    "Failed to load chunk /_next/static/immutable/chunks/3evqr7gmv5pog.js from module 361972",
    "ChunkLoadError",
  );
  Object.assign(event.properties, {
    $device_type: device,
    $screen_width: screen[0],
    $screen_height: screen[1],
    $viewport_width: viewport[0],
    $viewport_height: viewport[1],
    $pathname: pathname,
    $is_identified: identified,
  });
  return event;
}

test("drops a failed chunk in a link scanner's full-screen sandbox", () => {
  for (const pathname of ["/m/3f9c2a7e", "/claim/x"]) {
    const event = chunkLoad([1920, 1080], [1920, 1080], "Desktop", pathname);
    expect(dropUnfixableNoise(event)).toBeNull();
  }
});

test("keeps a signed-in person's failed chunk in full screen", () => {
  const event = chunkLoad(
    [1512, 982],
    [1512, 982],
    "Desktop",
    "/dashboard/matches",
    true,
  );
  expect(dropUnfixableNoise(event)).toBe(event);
});

test("keeps a signed-in person's failed chunk on a mailed link", () => {
  const event = chunkLoad(
    [1920, 1080],
    [1920, 1080],
    "Desktop",
    "/m/3f9c2a7e",
    true,
  );
  expect(dropUnfixableNoise(event)).toBe(event);
});

test("keeps an anonymous full-screen failed chunk off the mailed links", () => {
  for (const pathname of ["/dashboard/matches", "/", "/match/x", "/mx/y"]) {
    const event = chunkLoad([1920, 1080], [1920, 1080], "Desktop", pathname);
    expect(dropUnfixableNoise(event)).toBe(event);
  }
});

test("keeps a person's failed chunk in a normal window", () => {
  const event = chunkLoad([1920, 1080], [1920, 947]);
  expect(dropUnfixableNoise(event)).toBe(event);
});

test("keeps a failed chunk on a phone that fills its screen", () => {
  const event = chunkLoad([390, 844], [390, 844], "Mobile");
  expect(dropUnfixableNoise(event)).toBe(event);
});

test("keeps other errors from a full-screen desktop", () => {
  const event = chunkLoad([1920, 1080], [1920, 1080]);
  event.properties.$exception_list = [
    { type: "TypeError", value: "Cannot read properties of undefined" },
  ];
  expect(dropUnfixableNoise(event)).toBe(event);
});

test("keeps a failed chunk when the window size is unknown", () => {
  const event = exception("Failed to load chunk /x.js", "ChunkLoadError");
  event.properties.$device_type = "Desktop";
  event.properties.$pathname = "/m/3f9c2a7e";
  expect(dropUnfixableNoise(event)).toBe(event);
});

test("drops the stackless cross-origin Script error", () => {
  for (const value of ["Script error.", "Script error"]) {
    const event = exception(value, "Error");
    expect(dropUnfixableNoise(event)).toBeNull();
    event.properties.$exception_list[0].stacktrace = {
      type: "raw",
      frames: [],
    };
    expect(dropUnfixableNoise(event)).toBeNull();
  }
});

test("keeps a Script error that carries a stack", () => {
  const event = exception("Script error.", "Error");
  event.properties.$exception_list[0].stacktrace = {
    type: "raw",
    frames: [{ filename: "https://app.example/_next/x.js", lineno: 1 }],
  };
  expect(dropUnfixableNoise(event)).toBe(event);
});

test("keeps errors that only mention Script error", () => {
  for (const value of [
    "Script error. in film player",
    "Loading Script error: timeout",
    "script error.",
  ]) {
    const event = exception(value, "Error");
    expect(dropUnfixableNoise(event)).toBe(event);
  }
});

test("keeps a Script error chained to a real error", () => {
  const event = exception("Script error.", "Error");
  event.properties.$exception_list.push({
    type: "TypeError",
    value: "Cannot read properties of undefined",
  });
  expect(dropUnfixableNoise(event)).toBe(event);
});

test("keeps a stackless Script error from a signed-in person", () => {
  const event = exception("Script error.", "Error");
  event.properties.$is_identified = true;
  expect(dropUnfixableNoise(event)).toBe(event);
});

test("keeps a Script error chained to a cause that is not an object", () => {
  const event = exception("Script error.", "Error");
  event.properties.$exception_list.push("a string cause");
  expect(dropUnfixableNoise(event)).toBe(event);
});

/** PostHog issue 01a25c94: a fetch made by code injected into the page. */
function injectedFetchFailure(): CaptureResult {
  const event = exception("Failed to fetch", "TypeError");
  event.properties.$is_identified = true;
  event.properties.$exception_list[0].stacktrace = {
    type: "raw",
    frames: [
      { filename: "<anonymous>", function: "init", lineno: 43, colno: 43 },
      {
        filename: "<anonymous>",
        function: "Object.postUserData",
        lineno: 37,
        colno: 13,
      },
    ],
  };
  return event;
}

test("drops an error thrown from injected code alone", () => {
  expect(dropUnfixableNoise(injectedFetchFailure())).toBeNull();
});

test("keeps an injected-code error with any frame of ours", () => {
  const event = injectedFetchFailure();
  event.properties.$exception_list[0].stacktrace.frames.push({
    filename: "https://app.example/_next/static/chunks/film.js",
    function: "refresh",
    lineno: 1,
    colno: 900,
  });
  expect(dropUnfixableNoise(event)).toBe(event);
});

test("keeps a stack of native builtin frames, which carry no line", () => {
  const event = exception("Failed to fetch", "TypeError");
  event.properties.$exception_list[0].stacktrace = {
    type: "raw",
    frames: [{ filename: "<anonymous>", function: "Promise.all" }],
  };
  expect(dropUnfixableNoise(event)).toBe(event);
});

test("keeps a stackless Failed to fetch", () => {
  const event = exception("Failed to fetch", "TypeError");
  event.properties.$is_identified = true;
  expect(dropUnfixableNoise(event)).toBe(event);
});

test("keeps an injected-code error chained to an error of ours", () => {
  const event = injectedFetchFailure();
  event.properties.$exception_list.push({
    type: "TypeError",
    value: "Cannot read properties of undefined",
  });
  expect(dropUnfixableNoise(event)).toBe(event);
});
