import { expect, test } from "@playwright/test";

import {
  envNamedInLog,
  envNeeds,
  launchChromium,
  missingEnv,
  notConfigured,
  serverEnv,
  supabaseProblem,
} from "../scripts/eyes-on/environment.mjs";

const supabase = {
  NEXT_PUBLIC_SUPABASE_URL: "https://project.example",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon",
};
const noBrowser = new Error(
  "browserType.launch: Executable doesn't exist at x",
);

test.describe("eyes-on environment", () => {
  test("names every unset variable the accounts in use need", () => {
    expect(missingEnv({}, { verifier: true, labeller: false })).toEqual([
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_ANON_KEY",
      "EYES_ON_EMAIL",
      "EYES_ON_PASSWORD",
    ]);
    expect(
      missingEnv(
        { ...supabase, EYES_ON_LABELLER_EMAIL: " " },
        { verifier: false, labeller: true },
      ),
    ).toEqual(["EYES_ON_LABELLER_EMAIL", "EYES_ON_LABELLER_PASSWORD"]);
  });

  test("lists what a cloud session goes without, by name only", () => {
    expect(
      notConfigured({ AZURE_STORAGE_ACCOUNT: "a", AZURE_STORAGE_KEY: "k" }),
    ).toEqual(["SUPABASE_SERVICE_ROLE_KEY", "AZURE_STORAGE_CONTAINER"]);
  });

  test("reads the variable a server error names", () => {
    expect(
      envNamedInLog(
        "Error: SUPABASE_SERVICE_ROLE_KEY environment variable is required for admin operations",
      ),
    ).toBe("SUPABASE_SERVICE_ROLE_KEY");
    expect(envNamedInLog("GET /dashboard 200")).toBeNull();
  });

  test("a missing hours-left count does not block the page", () => {
    const missing =
      "SUPABASE_SERVICE_ROLE_KEY environment variable is required for admin operations";
    const scope = "[splitstep-hours-left] could not read usage {";
    const needs = envNeeds();
    needs.read(`${scope} error: '${missing}' }`);
    needs.read("GET /dashboard 200");
    needs.read(scope);
    needs.read(`  error: '${missing}'`);
    expect([...needs.hoursLeft]).toEqual(["SUPABASE_SERVICE_ROLE_KEY"]);
    expect([...needs.page]).toEqual([]);

    // The same variable asked for by the page itself still blocks it.
    needs.read("}");
    needs.read(`Error: ${missing}`);
    expect([...needs.page]).toEqual(["SUPABASE_SERVICE_ROLE_KEY"]);
    needs.clear();
    expect(needs.page.size + needs.hoursLeft.size).toBe(0);
  });

  test("a server behind a proxy uses it, but not for localhost", () => {
    expect(serverEnv({ A: "1" })).toEqual({ A: "1" });
    expect(
      serverEnv({ HTTPS_PROXY: "http://proxy:1", NO_PROXY: "internal" }),
    ).toMatchObject({
      NODE_USE_ENV_PROXY: "1",
      NO_PROXY: "internal,localhost,127.0.0.1",
    });
  });

  test("an unreachable Supabase is named by host, not by key", async () => {
    const problem = await supabaseProblem({
      ...supabase,
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1",
    });
    expect(problem).toContain("cannot reach 127.0.0.1:1");
    expect(problem).not.toContain("anon");
    expect(await supabaseProblem({ NEXT_PUBLIC_SUPABASE_URL: "nope" })).toBe(
      "NEXT_PUBLIC_SUPABASE_URL is not a URL",
    );
  });

  test("falls back to the cloud image's Chromium only when it has to", async () => {
    const launched: unknown[] = [];
    const launch = async (options?: unknown) => {
      launched.push(options);
      if (!options) throw noBrowser;
      return "browser";
    };
    expect(await launchChromium(launch as never, () => true)).toBe("browser");
    expect(launched).toEqual([
      undefined,
      { executablePath: "/opt/pw-browsers/chromium" },
    ]);
    await expect(launchChromium(launch as never, () => false)).rejects.toThrow(
      /^BLOCKED-ENV: no Chromium/,
    );
  });
});
