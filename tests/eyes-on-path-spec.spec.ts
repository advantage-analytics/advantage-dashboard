import { expect, test } from "@playwright/test";

import {
  fillSessionId,
  fillShareToken,
  hideShareToken,
  parsePathSpec,
  pathsToOpen,
} from "../scripts/eyes-on/path-spec.mjs";

test.describe("eyes-on path spec", () => {
  test("plain path is personal with no clicks", () => {
    expect(parsePathSpec("/dashboard/matches")).toEqual({
      team: false,
      labeller: false,
      guest: false,
      path: "/dashboard/matches",
      clicks: [],
    });
  });

  test("a /dashboard/team path selects the team by location", () => {
    expect(parsePathSpec("/dashboard/team/roster")).toEqual({
      team: true,
      labeller: false,
      guest: false,
      path: "/dashboard/team/roster",
      clicks: [],
    });
  });

  test("team: prefix selects the team and is stripped", () => {
    expect(parsePathSpec("team:/dashboard/opponents")).toEqual({
      team: true,
      labeller: false,
      guest: false,
      path: "/dashboard/opponents",
      clicks: [],
    });
  });

  test("prefix plus clicks", () => {
    expect(
      parsePathSpec("team:/dashboard/matches/new::Add their team::Next"),
    ).toEqual({
      team: true,
      labeller: false,
      guest: false,
      path: "/dashboard/matches/new",
      clicks: ["Add their team", "Next"],
    });
  });

  test("clicks without a prefix are unchanged", () => {
    expect(parsePathSpec("/dashboard/team/roster::Invite::Join link")).toEqual({
      team: true,
      labeller: false,
      guest: false,
      path: "/dashboard/team/roster",
      clicks: ["Invite", "Join link"],
    });
  });

  test("team: inside a click name is left alone", () => {
    expect(parsePathSpec("/dashboard::team:/x")).toEqual({
      team: false,
      labeller: false,
      guest: false,
      path: "/dashboard",
      clicks: ["team:/x"],
    });
  });

  test("an argument that is not a path is rejected", () => {
    expect(parsePathSpec("dashboard")).toBeNull();
    expect(parsePathSpec("team:dashboard")).toBeNull();
    expect(parsePathSpec("team:")).toBeNull();
  });

  test("labeller: prefix signs in as the labeller and is stripped", () => {
    expect(parsePathSpec("labeller:/label/guide")).toEqual({
      team: false,
      labeller: true,
      guest: false,
      path: "/label/guide",
      clicks: [],
    });
  });

  test("a /label path is the labeller's without a prefix", () => {
    expect(parsePathSpec("/label")).toEqual({
      team: false,
      labeller: true,
      guest: false,
      path: "/label",
      clicks: [],
    });
    expect(parsePathSpec("/label/[sessionId]::Overview")).toEqual({
      team: false,
      labeller: true,
      guest: false,
      path: "/label/[sessionId]",
      clicks: ["Overview"],
    });
  });

  test("team:/dashboard/team and a bare /dashboard are not labeller paths", () => {
    expect(parsePathSpec("team:/dashboard/team")).toEqual({
      team: true,
      labeller: false,
      guest: false,
      path: "/dashboard/team",
      clicks: [],
    });
    expect(parsePathSpec("/dashboard")).toEqual({
      team: false,
      labeller: false,
      guest: false,
      path: "/dashboard",
      clicks: [],
    });
  });

  test("/labels and /admin/labels are not the labeller area", () => {
    expect(parsePathSpec("/labels")?.labeller).toBe(false);
    expect(parsePathSpec("/admin/labels")?.labeller).toBe(false);
  });

  test("labeller: prefix on a dashboard path keeps it out of the team", () => {
    expect(parsePathSpec("labeller:/dashboard/team")).toEqual({
      team: false,
      labeller: true,
      guest: false,
      path: "/dashboard/team",
      clicks: [],
    });
  });

  test("guest: opens a path signed out, team and label areas included", () => {
    expect(parsePathSpec("guest:/login::Show password")).toEqual({
      team: false,
      labeller: false,
      guest: true,
      path: "/login",
      clicks: ["Show password"],
    });
    for (const path of ["guest:/dashboard/team", "guest:/label"])
      expect(parsePathSpec(path)).toMatchObject({
        team: false,
        labeller: false,
        guest: true,
      });
  });

  test("prefixes do not combine", () => {
    expect(parsePathSpec("guest:team:/dashboard")).toBeNull();
    expect(parsePathSpec("labeller:team:/dashboard")).toBeNull();
    expect(parsePathSpec("team:labeller:/label")).toBeNull();
    expect(parsePathSpec("labeller:label")).toBeNull();
  });

  test("fillSessionId resolves a [sessionId] segment when an id is set", () => {
    expect(fillSessionId("/label/[sessionId]", "abc")).toBe("/label/abc");
    expect(fillSessionId("/label/[sessionId]", "")).toBe("/label/[sessionId]");
    expect(fillSessionId("/label/guide", "abc")).toBe("/label/guide");
  });

  test("fillShareToken resolves only the share page's own segment", () => {
    expect(fillShareToken("/m/[token]?view=video", "abc")).toBe(
      "/m/abc?view=video",
    );
    expect(fillShareToken("/m/[token]", "")).toBe("/m/[token]");
    expect(fillShareToken("/join/[token]", "abc")).toBe("/join/[token]");
  });

  test("a share token is taken out of everything written down", () => {
    expect(hideShareToken("GET /m/abc?x=1 and /m/abc", "abc")).toBe(
      "GET /m/[token]?x=1 and /m/[token]",
    );
    expect(hideShareToken("/m/abc", "")).toBe("/m/abc");
  });

  test("a path named as changed keeps every size, given as unchanged too", () => {
    const changed = { spec: "/dashboard/matches", unchanged: false };
    const again = { spec: "/dashboard/matches", unchanged: true };
    const other = { spec: "/dashboard", unchanged: true };
    for (const named of [
      [changed, again, other],
      [again, changed, other],
    ])
      expect(pathsToOpen(named)).toEqual({
        paths: ["/dashboard/matches", "/dashboard"],
        unchanged: new Set(["/dashboard"]),
      });
  });
});
