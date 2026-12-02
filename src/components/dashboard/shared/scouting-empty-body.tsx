import { Binoculars } from "lucide-react";
import { TableEmptyBody } from "@/components/dashboard/shared/table-empty-body";
import { SCOUTING_UPLOAD_HREF } from "@/lib/matches/new-match-visit";

/** What the Opponents page says scouting film is for. */
const OPPONENTS_LINE =
  "Upload a match between two players you'll face, and both show up here with their stats.";

/**
 * A scouting view while the program holds no scouting film at all (design
 * frame 2c): not an empty cut but a feature not used yet, so the table's own
 * `TableEmptyBody` says what scouting is for and offers the upload — the
 * binoculars at 16px in ink-300, a 13px title, one ink-500 line and the blue
 * link that opens the wizard with For set to Scouting.
 *
 * Drawn by Opponents › Source › Scouting and by the Matches page's Scouting
 * pill; each passes the line that fits its page.
 */
export function ScoutingEmptyBody({
  description = OPPONENTS_LINE,
}: {
  description?: string;
}) {
  return (
    <TableEmptyBody
      icon={Binoculars}
      title="No scouting film yet"
      description={description}
      action={{ label: "Upload scouting film", href: SCOUTING_UPLOAD_HREF }}
    />
  );
}
