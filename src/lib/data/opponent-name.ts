import { UNKNOWN_OPPONENT_NAME } from "@/lib/data/personal-opponents";

/**
 * What a sentence about an opponent calls them. A group with no name on any
 * match has nobody to address ("Ask about Unknown" is not a sentence), and a
 * name typed surname-first ("Gimena, Cj") would put the comma on the button.
 */
export function opponentFirstName(name: string): string {
  if (name === UNKNOWN_OPPONENT_NAME) return "this opponent";
  return name.split(" ")[0].replace(/[,;]+$/, "") || "this opponent";
}
