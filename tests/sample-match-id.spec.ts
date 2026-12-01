import { expect, test } from "@playwright/test";

import { SAMPLE_MATCH_ID } from "@/lib/sample-match";
import { SAMPLE_MATCH_FIXTURE_ID } from "@/lib/sample-match/id";

test("the client's sample id is the fixture's own", () => {
  expect(SAMPLE_MATCH_FIXTURE_ID).toBe(SAMPLE_MATCH_ID);
});
