/**
 * The labeller's guide at `/label/guide`: the steps and rules a cleaned match
 * is held to, then the questions the console asks, then a lookup for changes
 * it did not ask about. Written for an outside vendor who has never seen the
 * tool, so it describes only what the console really does, in the words its
 * own rows and menus use. Never mentions a page a labeller cannot open.
 *
 * Plain data: `LabelGuide` (src/components/label/label-guide.tsx) renders it,
 * and the offline spec reads it. A key in a sentence is written `{⌘ enter}`,
 * one word a chip, and must be one of `LABEL_SHORTCUT_GROUPS`'s; the
 * Shortcuts section is drawn from that list and has no copy here.
 *
 * Bump `GUIDE_VERSION` (the day of the change) whenever the words change, so a
 * labeller can tell the guide they read from the one in front of them.
 */

export const GUIDE_VERSION = "2026-12-30";

/** The page's sections in order: each its anchor, heading and first line. */
export const GUIDE_SECTIONS = {
  steps: {
    id: "steps",
    heading: "Clean a match",
    intro:
      "Work in this order. The match is done when every point is checked, every flag is answered, every error is marked and the score matches.",
  },
  rules: { id: "rules", heading: "Rules", intro: null },
  questions: {
    id: "questions",
    heading: "Answer a question",
    intro:
      "When something looks wrong, a yellow row asks about it. Watch the point, then answer. {⌘ Z} takes any answer back.",
  },
  changes: {
    id: "changes",
    heading: "Make a change",
    intro:
      "For anything the console didn’t ask about. {↑ ↓} jumps between shots, and a change keeps that shot selected. {esc} goes back to watching, from where the video is.",
  },
  court: {
    id: "court",
    heading: "Place a shot",
    intro:
      "The court under the video shows where the highlighted shot was hit and where it landed. Click the court to change it, even while the point plays. After you add a shot, click where it was hit, then where it landed. Hold {Shift} while you click to place the other one instead. Zoom, above the court, shows one half at a time, bigger.",
  },
  shortcuts: {
    id: "shortcuts",
    heading: "Shortcuts",
    intro: "Press ? in the console for the same list.",
  },
} as const;

export const GUIDE_STEPS: readonly { title: string; body: string }[] = [
  {
    title: "Fix the games",
    body: "A game that starts in the wrong place moves every score after it, so start there.",
  },
  {
    title: "Check every point, in order",
    body: "Watch the point, fix what’s wrong, then click its check mark or press {⌘ enter}. It is checked and the next one plays. Any grey flag you didn’t answer stays open. Points with no flag count too: two players swapped on a shot raises none.",
  },
  {
    title: "Answer its flags as you go",
    body: "Amber flags are on the points most likely to have the wrong winner or ending, so watch those closely. A point’s amber and grey flags are asked in the order of the rally. Grey ones are less likely to be wrong, and rarely change the score. Some amber flags sit between points, such as a game that isn’t finished.",
  },
  {
    title: "Go back to what’s left",
    body: "{]} goes to the next flag still open. After it, {⌘ enter} goes to the flag after that, until you click another point.",
  },
  {
    title: "Mark its error as you go",
    body: "A point that ends in an error asks forced or unforced until you answer. Press {E} for forced or {U} for unforced, then check the point. The blue flag at the top goes to any you skipped.",
  },
  {
    title: "Publish",
    body: "Publish is at the bottom of the point list. It turns blue once nothing is left to do. The player sees the match straight away, and you can’t edit it after that unless an admin sends it back.",
  },
];

/** What the steps do not say: a published match is checked against both. */
export const GUIDE_RULES: readonly string[] = [
  "Never delete a rally. If you’re unsure, it’s a point.",
  "Only place a landing when the console asks, or when it’s clearly wrong.",
  "If you can’t work a flag out, leave it. You can still publish.",
];

export interface GuideQuestion {
  icon: "hook" | "combine" | "switch" | "score";
  /** The row's own words, reason and answers, as the console draws them. */
  title: string;
  reason?: string;
  answers: readonly { label: string; keys?: string; quiet?: boolean }[];
  /** What it is asking, and what the answers do. */
  means: string;
}

export const GUIDE_QUESTION_GROUPS: readonly {
  heading: string;
  items: readonly GuideQuestion[];
}[] = [
  {
    heading: "About a shot",
    items: [
      {
        icon: "hook",
        title: "Missing shot by Near?",
        answers: [
          { label: "Add", keys: "A" },
          { label: "No", keys: "N", quiet: true },
        ],
        means:
          "The same player hit twice in a row. Add puts the other player’s shot between them, and the court asks where it went.",
      },
      {
        icon: "hook",
        title: "Let or fault?",
        answers: [
          { label: "Let", keys: "L" },
          { label: "Fault", keys: "⇧Y" },
          { label: "No", keys: "N", quiet: true },
        ],
        means:
          "A serve was called in, then the same player served again. Let or Fault joins the two into one point. No keeps them apart. Fault takes Y when it’s the likelier answer, so read the row first.",
      },
    ],
  },
  {
    heading: "Between two points",
    items: [
      {
        icon: "combine",
        title: "Combine 6 and 7?",
        reason: "Both served from the deuce side",
        answers: [
          { label: "Yes", keys: "Y" },
          { label: "No", keys: "N", quiet: true },
        ],
        means:
          "One point was cut in two. If you see two real points, say No and look for a missing point between them.",
      },
    ],
  },
  {
    heading: "About a game",
    items: [
      {
        icon: "hook",
        title: "Game 3 isn’t finished at 30–40",
        reason: "Pull 1 point from game 4",
        answers: [{ label: "Move here", keys: "Y" }],
        means:
          "The next game starts too early. Move here brings its first points back. When a point is more likely missing, the answer is Add point.",
      },
      {
        icon: "hook",
        title: "Game 3 is already won",
        reason: "2 points after it belong to the next game",
        answers: [{ label: "Move to game 4", keys: "Y" }],
        means:
          "The next game starts too late. The extra points move into it, and on through later games if they need to.",
      },
      {
        icon: "switch",
        title: "Same server two games in a row",
        answers: [{ label: "Far serves", keys: "Y" }],
        means:
          "Check who serves on the video. The answer changes this game and the ones after it, so the servers take turns.",
      },
      {
        icon: "switch",
        title: "Players at the wrong end",
        answers: [{ label: "Switch 4 points", keys: "Y" }],
        means:
          "The two players’ shots are swapped. Switching changes who hit each shot and who won. The server stays. Near and Far keep their names all match, even after they change ends.",
      },
      {
        icon: "score",
        title: "Does the video start mid-match?",
        answers: [
          { label: "It starts at 0–0", quiet: true },
          { label: "Set the starting score" },
        ],
        means:
          "The score doesn’t add up from 0–0. If the recording started late, set the score before the first point you can see.",
      },
    ],
  },
];

export interface GuideChange {
  want: string;
  /** The key that does it, as a sentence writes one: "⇧ X". */
  keys?: string;
  /** The menu row that does it, in its own words. */
  menu?: string;
  /** Neither: what to do. */
  how?: string;
}

export const GUIDE_CHANGE_GROUPS: readonly {
  heading: string;
  /** Where every change in the group is found. */
  where: string;
  rows: readonly GuideChange[];
}[] = [
  {
    heading: "A shot",
    where: "Press its key on the highlighted shot, even as it plays.",
    rows: [
      { want: "Change in, out or net", keys: "C" },
      { want: "Switch who hit it", keys: "H" },
      { want: "Add a shot after it", keys: "A" },
      { want: "Mark a serve as a let", keys: "L" },
      { want: "Start a new point here", keys: "X" },
      { want: "Delete it", keys: "⌫" },
      { want: "Undo every change to it", keys: "R" },
      { want: "Set its time to this frame", keys: "T" },
    ],
  },
  {
    heading: "A point",
    where: "Open the ⋯ menu on its row.",
    rows: [
      { want: "Join it to the next point", keys: "⇧ X" },
      { want: "Add a point with no row", menu: "Add a point" },
      { want: "Swap both players for the whole point", menu: "Switch players" },
      { want: "Leave it out, it was a let", menu: "Mark as a let" },
      {
        want: "Count who won, but not its shots",
        menu: "Can’t see this point",
      },
      { want: "Begin the next game at it", menu: "Start a new game here" },
    ],
  },
  {
    heading: "A game",
    where: "Click its name, such as Game 3.",
    rows: [
      { want: "Change who serves", menu: "Switch server" },
      { want: "Join it to the game above or below", menu: "Combine with game" },
      { want: "Play it as a tiebreak", menu: "Make it a tiebreak" },
      { want: "Count who won, but not its shots", menu: "Can’t see this game" },
      { want: "Move where it starts", how: "Drag its band up or down" },
    ],
  },
];
