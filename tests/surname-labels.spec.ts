import { expect, test } from "@playwright/test";

import { surname, surnameLabels, surnameList } from "@/lib/data/match-utils";

/**
 * The player labels the match report's cards print (design 04 F1): surnames,
 * unless that would make the two sides read the same. Pure and offline.
 */

test.describe("surname", () => {
  test("takes the last word of a name", () => {
    expect(surname("Marcus Reid")).toBe("Reid");
  });

  test("a surname that opens with a particle keeps it", () => {
    expect(surname("  Ana  de la Cruz ")).toBe("de la Cruz");
    expect(surname("Emon van Loben Sels")).toBe("van Loben Sels");
    // The first word is the given name, even when it spells a particle.
    expect(surname("Le Minh")).toBe("Minh");
  });

  test("a capitalised middle word is a name, not a particle", () => {
    // Vietnamese and Chinese middle names spell particles when romanised.
    expect(surname("Thanh Van Nguyen")).toBe("Nguyen");
    expect(surname("Minh Le Tran")).toBe("Tran");
    expect(surname("Li Da Wei")).toBe("Wei");
    // So a capitalised particle is read the same way: the last word.
    expect(surname("Ludwig Van Beethoven")).toBe("Beethoven");
  });

  test("a single-word name comes back as-is", () => {
    expect(surname("Okafor")).toBe("Okafor");
  });

  test("skips a generational suffix", () => {
    expect(surname("Marcus Reid Jr.")).toBe("Reid");
    expect(surname("Marcus Reid, Jr.")).toBe("Reid");
    expect(surname("Tom Okafor III")).toBe("Okafor");
  });

  test("keeps both partners of a doubles side", () => {
    expect(surname("Marcus Reid & Tom Okafor")).toBe("Reid & Okafor");
  });
});

test.describe("surnameLabels", () => {
  test("different surnames print as surnames, in the order given", () => {
    expect(surnameLabels("Marcus Reid", "Tom Okafor")).toEqual([
      "Reid",
      "Okafor",
    ]);
  });

  test("a shared surname gains first initials", () => {
    expect(surnameLabels("Marcus Reid", "Daniel Reid")).toEqual([
      "M. Reid",
      "D. Reid",
    ]);
    expect(surnameLabels("Marcus Reid", "daniel REID")).toEqual([
      "M. Reid",
      "d. REID",
    ]);
  });

  test("a shared surname and initial falls back to the full names", () => {
    expect(surnameLabels("Marcus Reid", "Mia Reid")).toEqual([
      "Marcus Reid",
      "Mia Reid",
    ]);
  });

  test("never returns two identical labels for different names", () => {
    const [you, opp] = surnameLabels("Reid", "Marcus Reid");
    expect(you.toLowerCase()).not.toBe(opp.toLowerCase());
  });
});

test.describe("surnameList", () => {
  test("names any number of players by surname, in the order given", () => {
    expect(
      surnameList(["Emon van Loben Sels", "Andy Nguyen", "Rudy Quan"]),
    ).toEqual(["van Loben Sels", "Nguyen", "Quan"]);
  });

  test("only the players who share a surname gain initials", () => {
    expect(surnameList(["Aidan Kim", "Jay Kim", "Rudy Quan"])).toEqual([
      "A. Kim",
      "J. Kim",
      "Quan",
    ]);
  });

  test("a shared surname and initial falls back to the full names", () => {
    expect(surnameList(["Aidan Kim", "Alex Kim", "Rudy Quan"])).toEqual([
      "Aidan Kim",
      "Alex Kim",
      "Quan",
    ]);
  });
});
