import { expect, test } from "@playwright/test";
import { realLabellingWork } from "../scripts/eyes-on/labeller-work";

const session = (id: string, name: string | null) => ({
  id,
  matches: { tournament_name: name },
});

test("an account with only the script's own seed may be seeded again", () => {
  expect(realLabellingWork([])).toEqual([]);
  expect(
    realLabellingWork([session("seed", "Eyes-on seed · labeller")]),
  ).toEqual([]);
});

test("any other session is real work, named or not", () => {
  const found = realLabellingWork([
    session("seed", "Eyes-on seed · labeller"),
    session("named", "Spring Invitational"),
    session("unnamed", null),
    { id: "unreadable", matches: null },
  ]);
  expect(found.map((row) => row.id)).toEqual([
    "named",
    "unnamed",
    "unreadable",
  ]);
});
