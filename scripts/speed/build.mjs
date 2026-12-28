#!/usr/bin/env node
// `next build` for /pr-check Stage 3c, in the current directory.
//
// The build imports every route, and the Stripe ones throw at import without
// their secrets. A cloud session has no Stripe secrets and should not get any,
// so obvious fakes stand in for the build alone when neither the shell nor
// .env.local sets them. The server measure.mjs starts never sees them.
import { spawn } from "node:child_process";
import { join } from "node:path";

import { serverEnv } from "../eyes-on/environment.mjs";
import { loadEnvLocal } from "../lib/env.ts";

const cwd = process.cwd();
loadEnvLocal(cwd);
for (const name of ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"]) {
  if (process.env[name]?.trim()) continue;
  process.env[name] = "placeholder-not-a-stripe-secret";
  console.log(`build: ${name} unset; using a placeholder`);
}
spawn(
  process.execPath,
  [join(cwd, "node_modules", "next", "dist", "bin", "next"), "build"],
  { cwd, stdio: "inherit", env: serverEnv(process.env) },
).on("exit", (code) => process.exit(code ?? 1));
