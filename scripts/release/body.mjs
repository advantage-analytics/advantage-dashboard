// What the release PR says, as pure functions a spec can drive.
// `update-release-pr.mjs` reads the facts from GitHub and writes the answer.

const START = "<!-- release:start -->";
const END = "<!-- release:end -->";

/** What a person looks at before this reaches production, and the paths. */
const LOOK_AT = [
  {
    say: "migrations (apply them first)",
    paths: /^supabase\/migrations\//,
  },
  {
    say: "Edge Functions (they run from what is deployed, not from git)",
    paths: /^supabase\/functions\//,
  },
  {
    say: "billing and credits",
    paths:
      /^(src\/app\/api\/(billing|credits|create-checkout-session|webhooks\/stripe)\/|src\/app\/dashboard\/settings\/(plan|subscription)\/|src\/lib\/(services\/)?(billing|credits)\/|src\/lib\/stripe\/|src\/lib\/data\/credits-server\.ts$|src\/components\/dashboard\/(billing|credits)\/)/,
  },
  {
    say: "cron jobs and webhooks",
    paths: /^(src\/app\/api\/(cron|webhooks)\/(?!stripe\/))/,
  },
  {
    say: "how the site is served",
    paths: /^(src\/proxy\.ts|vercel\.json|next\.config\.ts)$/,
  },
  { say: "GitHub workflows", paths: /^\.github\/workflows\// },
];

/** A PR title as text: no mentions, and no markup that could end the block. */
const plain = (text) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("@", "@\u200b")
    .replace(/[\r\n]+/g, " ");

/**
 * The generated block.
 *
 * @param {{
 *   prs: { number: number, title: string }[],
 *   files: string[],
 *   tip: string,
 *   notes?: string[],
 * }} release
 */
export function releaseBlock({ prs, files, tip, notes = [] }) {
  const count = `${prs.length} PR${prs.length === 1 ? "" : "s"} waiting`;
  const look = LOOK_AT.flatMap(({ say, paths }) => {
    const hits = files.filter((f) => paths.test(f)).length;
    return hits === 0 ? [] : [`- ${say}: ${hits} file${hits === 1 ? "" : "s"}`];
  });
  return [
    START,
    `**${count}**`,
    "",
    ...prs.map((pr) => `- ${plain(pr.title)} (#${pr.number})`),
    "",
    "**Look at before merging**",
    "",
    ...(look.length + notes.length === 0
      ? ["- nothing flagged"]
      : [...notes.map((note) => `- ${note}`), ...look]),
    "",
    `Listed at ${tip.slice(0, 9)}, where \`verify\` passed. A newer commit is not listed until its CI passes. Write anything else below this block.`,
    END,
  ].join("\n");
}

/**
 * `body` with its block replaced, or put on top where it has none. Anything a
 * person or a gate wrote outside the block stays as it is.
 *
 * @param {string | null} body
 * @param {string} block
 */
export function withBlock(body, block) {
  const text = body ?? "";
  const from = text.indexOf(START);
  const to = text.indexOf(END, from);
  if (from === -1 || to === -1)
    return text.trim() === "" ? block : `${block}\n\n${text}`;
  return text.slice(0, from) + block + text.slice(to + END.length);
}
