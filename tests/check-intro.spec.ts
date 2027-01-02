import { expect, test } from "@playwright/test";

import {
  checkIntroLead,
  checkIntroShort,
  showsCheckIntro,
} from "../src/lib/data/check-intro";

/**
 * The report's first-check notice: who sees it, and what it says.
 */

const base = { canCheck: true, owner: true, toCheck: 3, seen: false };

test.describe("showsCheckIntro", () => {
  test("the owner of a match with points to check, who has never been in", () => {
    expect(showsCheckIntro(base)).toBe(true);
  });

  test("never once the Check room has been opened", () => {
    expect(showsCheckIntro({ ...base, seen: true })).toBe(false);
  });

  test("never an admin reading someone else's match", () => {
    expect(showsCheckIntro({ ...base, owner: false })).toBe(false);
  });

  test("never where checking is not offered (verified, pending, no video)", () => {
    expect(showsCheckIntro({ ...base, canCheck: false })).toBe(false);
  });

  test("never without a real count: nothing left, or not counted yet", () => {
    expect(showsCheckIntro({ ...base, toCheck: 0 })).toBe(false);
    expect(showsCheckIntro({ ...base, toCheck: null })).toBe(false);
    expect(showsCheckIntro({ ...base, toCheck: undefined })).toBe(false);
  });
});

test.describe("checkIntroLead", () => {
  test("counts points, singular and plural", () => {
    expect(checkIntroLead(1)).toBe("Advantage wasn’t sure about 1 point.");
    expect(checkIntroLead(3)).toBe("Advantage wasn’t sure about 3 points.");
  });
});

test("the narrow column's line keeps the count, and its singular", () => {
  expect(checkIntroShort(1)).toBe("1 point to check");
  expect(checkIntroShort(3)).toBe("3 points to check");
});
