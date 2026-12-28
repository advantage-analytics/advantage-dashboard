import {
  canUploadForProgram,
  isProgramStaff,
  type Workspace,
} from "@/lib/workspace/types";
import type { StartCard } from "./start-cards";

const PERSONAL_CARDS: StartCard[] = [
  {
    href: "/dashboard/matches/new",
    title: "New match",
    body: "Advantage Intelligence charts every point",
    art: "court",
  },
  {
    // The sidebar's own "Create team workspace" destination.
    href: "/claim/team",
    title: "Join your team",
    body: "Find your program and ask to join",
    art: "roster",
  },
  {
    href: "/dashboard/ask",
    title: "Ask about your game",
    body: "Your serve, your returns, an opponent",
    art: "ask",
  },
];

/**
 * A Home's action cards. The workspace alone decides them, so the page and its
 * loading screen draw the same ones.
 */
export function startCardsFor(active: Workspace): StartCard[] {
  if (active.kind === "personal") return PERSONAL_CARDS;
  const myPlayerId = active.role === "player" ? active.myPlayerId : null;
  const isStaff = isProgramStaff(active);
  const canUpload = canUploadForProgram(active);
  // The same cards at every stage, each only for someone who can act on it.
  const newMatch: StartCard[] = canUpload
    ? [
        {
          href: "/dashboard/matches/new",
          title: "New match",
          body: "Advantage Intelligence charts every point",
          art: "court",
        },
      ]
    : [];
  return myPlayerId
    ? [
        ...newMatch,
        {
          href: `/dashboard/team/roster/${myPlayerId}`,
          title: "Your profile",
          body: "Your season, match by match",
          art: "roster",
        },
        {
          href: "/dashboard/team/ask",
          title: "Ask about your game",
          body: "Your serve, your returns, an opponent",
          art: "ask",
        },
        // A player who may not add matches still has three things to do.
        ...(canUpload
          ? []
          : [
              {
                href: "/dashboard/matches",
                title: "Team matches",
                body: "Every match your team has added",
                art: "court" as const,
              },
            ]),
      ]
    : [
        ...newMatch,
        ...(isStaff
          ? [
              {
                href: "/dashboard/team/roster?add=player",
                title: "Invite players",
                body: "Add them or send an invite",
                art: "roster" as const,
              },
            ]
          : []),
        {
          href: "/dashboard/team/ask",
          title: "Ask about the team",
          body: "Compare players, scout an opponent",
          art: "ask",
        },
      ];
}
