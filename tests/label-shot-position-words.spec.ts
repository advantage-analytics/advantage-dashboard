import { expect, test } from "@playwright/test";
import {
  depthWords,
  directionWords,
  unplacedWords,
} from "../src/components/admin/labels/shot-position-words";

const spots = (
  contactY: number | null,
  landingY: number | null,
  stroke: "forehand" | "first_serve" = "forehand",
) => ({
  stroke,
  contactX: contactY === null ? null : 1,
  contactY,
  landingX: landingY === null ? null : -2,
  landingY,
});

test("depth reads against the nearer baseline, the service box or the net", () => {
  expect(depthWords(-0.65)).toBe("0.65 m behind the near baseline");
  expect(depthWords(24.12)).toBe("0.35 m behind the far baseline");
  expect(depthWords(18.34)).toBe("5.43 m inside the far baseline");
  expect(depthWords(14.1)).toBe("in the far service box, 2.21 m from the net");
  expect(depthWords(3)).toBe("3.00 m inside the near baseline");
});

test("a direction's tooltip says where the ball was hit and landed", () => {
  expect(directionWords("Crosscourt", spots(-1.6, 19.6))).toEqual({
    label: "Crosscourt",
    detail: [
      "Hit 1.60 m behind the near baseline",
      "Landed 4.17 m inside the far baseline",
    ],
  });
  expect(directionWords("Wide", spots(-0.2, 14.1, "first_serve")).label).toBe(
    "Wide serve",
  );
});

test("a landing read from the next air stroke, and one that disagrees with it", () => {
  expect(
    directionWords("Middle", spots(20, 6), { filledFrom: 5 }).detail,
  ).toEqual([
    "Hit 3.77 m inside the far baseline",
    "No bounce: shot 5 met the ball in the near service box, 5.88 m from the net",
  ]);
  expect(
    directionWords("Middle", spots(20, 6), {
      apart: { shot: 5, metres: 1.24 },
    }).detail.at(-1),
  ).toBe("1.2 m from where shot 5 met the ball");
});

test("an end not placed yet: what is missing, then the click that places it", () => {
  expect(unplacedWords("hit", spots(null, null))).toEqual({
    label: "Hit and landing aren’t placed yet",
    detail: ["Click where the ball was hit on the court"],
  });
  expect(unplacedWords("hit", spots(null, 6)).label).toBe(
    "Hit isn’t placed yet",
  );
  expect(unplacedWords("landing", spots(3, null))).toEqual({
    label: "Landing isn’t placed yet",
    detail: ["Click where the ball landed on the court"],
  });
});
