/**
 * The short form a visual prints for a measure's label: "1st serve won" for
 * "First-serve points won", as the player profile already names it
 * (`player-measures.ts`). Display only. The label itself stays canonical in
 * the answer: the prose quotes it, and a row's film link finds its measure
 * by it (`measureForLabel`, `figure-video.ts`), so nothing but the drawn text
 * may change. A label with no short form — most of them, and every name —
 * comes back as it is.
 *
 * A qualifier after a comma ("First serves in, opponent") is kept, behind
 * the short form.
 */
const SHORT: Readonly<Record<string, string>> = {
  "first serves in": "1st serve in",
  "second serves in": "2nd serve in",
  "first serves hit": "1st serves hit",
  "second serves hit": "2nd serves hit",
  "first-serve points won": "1st serve won",
  "second-serve points won": "2nd serve won",
  "first-serve returns": "1st returns",
  "second-serve returns": "2nd returns",
  "first-serve returns in": "1st returns in",
  "second-serve returns in": "2nd returns in",
  "first-serve return points won": "1st return won",
  "second-serve return points won": "2nd return won",
  "break points saved": "BP saved",
  "break points faced": "BP faced",
  "break points converted": "BP converted",
  "break point chances created": "BP chances",
  "forehand winners": "FH winners",
  "backhand winners": "BH winners",
  "forehand unforced errors": "FH unforced errors",
  "backhand unforced errors": "BH unforced errors",
  "returns hit deep behind the baseline": "Returns behind baseline",
  "returns hit near the baseline": "Returns near baseline",
  "returns hit inside the baseline": "Returns inside baseline",
};

export function askShortLabel(label: string): string {
  const [name, ...qualifier] = label.split(",");
  const short = SHORT[name.trim().toLowerCase()];
  if (!short) return label;
  return qualifier.length > 0 ? `${short},${qualifier.join(",")}` : short;
}
