// What the eyes-on and speed harnesses need from the machine they run on, and
// how they say so when it is missing.
//
// Anything missing is reported as one line starting "BLOCKED-ENV:" that names
// variables and hosts, never values. /pr-check copies that line into the
// receipt's note, so a setup gap is not mistaken for a broken page.

import { chromium } from "@playwright/test";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";

export const BLOCKED = "BLOCKED-ENV:";

/** Where Claude Code's cloud image keeps its own Chromium. */
const CLOUD_CHROMIUM = "/opt/pw-browsers/chromium";

const isSet = (env, name) => Boolean(env[name]?.trim());

/** The variables a capture cannot start without, by the accounts it uses. */
export function missingEnv(env, { verifier, labeller }) {
  return [
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    ...(verifier ? ["EYES_ON_EMAIL", "EYES_ON_PASSWORD"] : []),
    ...(labeller
      ? ["EYES_ON_LABELLER_EMAIL", "EYES_ON_LABELLER_PASSWORD"]
      : []),
  ].filter((name) => !isSet(env, name));
}

/** Unset variables that leave part of a page empty without failing it. A
 * cloud session leaves these out on purpose; the verifier must not read the
 * gap (no video, say) as the branch's doing. */
export function notConfigured(env) {
  return [
    "SUPABASE_SERVICE_ROLE_KEY",
    "AZURE_STORAGE_ACCOUNT",
    "AZURE_STORAGE_KEY",
    "AZURE_STORAGE_CONTAINER",
  ].filter((name) => !isSet(env, name));
}

/** The variable a dev-server log line says it needs, or null. */
export function envNamedInLog(line) {
  return (
    line.match(/\b([A-Z][A-Z0-9_]+) environment variable is required/)?.[1] ??
    null
  );
}

/** Reads that fail quietly without the service-role key and leave the rest of
 * the page fair to judge. Each is known by what the server logs. */
const SIDE_READS = [
  // The header asks for this on every dashboard page.
  { log: /\[splitstep-hours-left\]/, part: "video hours left" },
  // reconcileBeforePageRead(): the matches list, both Homes, the roster and
  // match detail refresh matches still being analyzed before they render.
  {
    log: /\] (reconciliation|results sweep) failed/,
    part: "latest status of a match still being analyzed",
  },
];

/** Reads a dev server's log line by line, and sorts each variable it asks for
 * into what the page itself needs (`page`) and what only a side read needs
 * (`notChecked`). Node wraps a long logged object, so the message can be on
 * the line before the variable. */
export function envNeeds() {
  const page = new Set();
  const notChecked = new Set();
  let previous = "";
  return {
    page,
    notChecked,
    read(line) {
      const name = envNamedInLog(line);
      if (name) {
        const message = /\[[\w -]+\]/.test(line) ? line : previous;
        const side = SIDE_READS.find(({ log }) => log.test(message));
        // The tag says which code asked, so an unknown side read can be found.
        const tag = message.match(/\[[\w -]+\]/)?.[0];
        if (side) notChecked.add(`${side.part}: needs ${name}`);
        else page.add(tag ? `${name} (${tag})` : name);
      }
      previous = line;
    },
    clear() {
      page.clear();
      notChecked.clear();
    },
  };
}

/** The environment for a Node server we start. Node's fetch ignores
 * HTTPS_PROXY unless told otherwise, and a cloud session may only reach
 * Supabase through one. */
export function serverEnv(env) {
  if (!env.HTTPS_PROXY && !env.https_proxy) return { ...env };
  const noProxy = [env.NO_PROXY ?? env.no_proxy, "localhost", "127.0.0.1"]
    .filter(Boolean)
    .join(",");
  return {
    ...env,
    NODE_USE_ENV_PROXY: "1",
    NO_PROXY: noProxy,
    no_proxy: noProxy,
  };
}

/** Why Supabase cannot be used from here, or "" when it can. Asked in a child
 * process because Node reads its proxy settings only at startup. */
export function supabaseProblem(env) {
  let host;
  try {
    host = new URL(env.NEXT_PUBLIC_SUPABASE_URL.trim()).host;
  } catch {
    return Promise.resolve("NEXT_PUBLIC_SUPABASE_URL is not a URL");
  }
  const ask = `
    fetch(new URL("/auth/v1/health", process.env.NEXT_PUBLIC_SUPABASE_URL.trim()), {
      headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY.trim() },
      signal: AbortSignal.timeout(15000),
    }).then((r) => console.log(r.status), () => console.log("unreachable"));`;
  return new Promise((done) => {
    execFile(
      process.execPath,
      ["-e", ask],
      { env: serverEnv(env), timeout: 20_000 },
      (_error, stdout) => {
        const answer = stdout.trim();
        if (answer === "401" || answer === "403")
          done(`NEXT_PUBLIC_SUPABASE_ANON_KEY was refused by ${host}`);
        else if (/^\d+$/.test(answer)) done("");
        else
          done(
            `cannot reach ${host} (is it in the environment's allowed hosts?)`,
          );
      },
    );
  });
}

/** Playwright's own Chromium, or the cloud image's when that one was never
 * downloaded. Throws a BLOCKED-ENV error when there is neither. */
export async function launchChromium(
  launch = (options) => chromium.launch(options),
  hasCloudChromium = () => existsSync(CLOUD_CHROMIUM),
) {
  try {
    return await launch();
  } catch (error) {
    if (!/Executable doesn't exist/.test(String(error))) throw error;
    if (hasCloudChromium()) return launch({ executablePath: CLOUD_CHROMIUM });
    throw new Error(
      `${BLOCKED} no Chromium for Playwright (npx playwright install chromium)`,
      { cause: error },
    );
  }
}
