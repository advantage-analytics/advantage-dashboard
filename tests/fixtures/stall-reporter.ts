import * as os from "node:os";

import type { Reporter, TestCase } from "@playwright/test/reporter";

/** Well past the 30 s test timeout: only a test the timeout cannot stop gets here. */
const STALL_MS = 2 * 60_000;
const CHECK_MS = 60_000;

/**
 * Names the tests a stalled CI run is stuck in.
 *
 * A test that blocks its worker (a synchronous loop, a frozen machine) never
 * reaches Playwright's own timeout, and `globalTimeout` ends the run without
 * saying which test was running. This prints the tests in flight while the run
 * is still alive, so the job's live log has them even if the runner is lost.
 */
export default class StallReporter implements Reporter {
  private running = new Map<string, { test: TestCase; since: number }>();
  private timer?: NodeJS.Timeout;

  onBegin() {
    this.timer = setInterval(() => this.report(STALL_MS), CHECK_MS);
    this.timer.unref();
  }

  onTestBegin(test: TestCase) {
    this.running.set(test.id, { test, since: Date.now() });
  }

  onTestEnd(test: TestCase) {
    this.running.delete(test.id);
  }

  /** The run-level errors, `globalTimeout` among them. */
  onError() {
    this.report(0);
  }

  onEnd() {
    clearInterval(this.timer);
  }

  printsToStdio() {
    return false;
  }

  private report(minMs: number) {
    const now = Date.now();
    for (const { test, since } of this.running.values()) {
      if (now - since < minMs) continue;
      const { file, line } = test.location;
      const seconds = Math.round((now - since) / 1000);
      const freeMb = Math.round(os.freemem() / 1024 / 1024);
      console.error(
        `\n[stall] still running after ${seconds}s (${freeMb} MB free): ${file}:${line} ${test.title}`,
      );
    }
  }
}
