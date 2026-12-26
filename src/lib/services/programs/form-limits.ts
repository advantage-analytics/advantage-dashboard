import { PERSON_NAME_MAX } from "@/lib/data/person-name-case";

/**
 * The longest each answer on the claim and request forms may be. Those forms
 * work signed out and file what they are given, so the server says how much;
 * all are well past what a person types.
 */
const LIMITS = {
  // The longest address mail can go to.
  email: { max: 254, name: "email address" },
  fullName: { max: PERSON_NAME_MAX, name: "name" },
  name: { max: PERSON_NAME_MAX, name: "name" },
  note: { max: 4000, name: "note" },
  programKey: { max: 200, name: "program" },
  role: { max: 100, name: "role" },
  school: { max: 200, name: "school name" },
  team: { max: 100, name: "team" },
} as const;

type Field = keyof typeof LIMITS;

/** What to say of the first answer that is too long, or not text; or null. */
export function tooLong(
  answers: Partial<Record<Field, string | null>>,
): string | null {
  for (const field of Object.keys(LIMITS) as Field[]) {
    const { max, name } = LIMITS[field];
    const answer: unknown = answers[field];
    if (answer === undefined || answer === null) continue;
    // A form only sends text; whatever else comes has no length to go by.
    if (typeof answer !== "string") {
      return `Check the ${name} and try again.`;
    }
    if (answer.length > max) {
      return `That ${name} is too long. Keep it to ${max} characters.`;
    }
  }
  return null;
}
