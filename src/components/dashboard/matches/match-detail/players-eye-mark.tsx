import { SlashMark } from "./slash-mark";

/** The eye that says whether players can open something: Lucide's `eye`. */
export function PlayersEyeMark({ open }: { open: boolean }) {
  return (
    <SlashMark on={open} className="size-[15px]">
      <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
      <circle cx="12" cy="12" r="3" />
    </SlashMark>
  );
}
