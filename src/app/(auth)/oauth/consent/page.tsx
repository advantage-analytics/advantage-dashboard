import { redirect } from "next/navigation";
import { errorHref } from "@/lib/auth/confirm-link";
import {
  connectorApp,
  consentPath,
  getOAuthAuthorizationDetails,
  goesToConnector,
  MISSING_AUTHORIZATION_ERROR,
  readAuthorizationId,
  UNKNOWN_CLIENT_ERROR,
} from "@/lib/auth/oauth-consent";
import { createClient } from "@/lib/supabase/server";
import { decideOAuthConsent } from "./actions";
import { ConsentView } from "./consent-view";

export const metadata = { title: "Connect an app" };

/**
 * The OAuth 2.1 consent screen — Supabase Auth's "authorization path" for
 * this project (docs/ask-mcp-connector.md). A third-party client (a
 * Claude connecting to `/api/mcp`) sends the person here with an
 * `authorization_id`; this page reads the request and hands it to
 * `ConsentView`, which says who is asking and what they would get, and whose
 * two buttons tell Supabase the decision through a Server Action
 * (`actions.ts`), which redirects back to the client.
 *
 * Signed-out visitors go to `/login` with this page as `next`, so the
 * request survives the sign-in. A request the person already approved
 * answers with a redirect URL instead of details, and is followed at once.
 *
 * A client whose callback is not an app Advantage connects to
 * (`goesToConnector`) is turned away before any button is drawn or any
 * earlier consent is followed, and the action checks again before an
 * approval.
 *
 * The GET does nothing but read: as on `/confirm`, nothing is decided until
 * a button is pressed, so a link fetched by a scanner changes nothing.
 */
export default async function ConsentPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const authorizationId = readAuthorizationId(params.authorization_id);
  if (!authorizationId) redirect(errorHref(MISSING_AUTHORIZATION_ERROR));

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(consentPath(authorizationId))}`);
  }
  // The access token the consent calls carry: the session's, read only
  // after `getUser()` has verified it against Supabase Auth.
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) {
    redirect(`/login?next=${encodeURIComponent(consentPath(authorizationId))}`);
  }

  const read = await getOAuthAuthorizationDetails({
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL!,
    anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    accessToken: session.access_token,
    authorizationId,
  });
  if (!read.ok) redirect(errorHref(read.message));
  // Only an app Advantage connects to is offered Allow, or sent a code for
  // an earlier consent (`oauth-consent.ts`).
  if (!goesToConnector(read.value)) redirect(errorHref(UNKNOWN_CLIENT_ERROR));
  if (read.value.kind === "redirect") redirect(read.value.redirectUrl);
  const request = read.value;

  let returnsTo: string | null = null;
  try {
    returnsTo = request.redirectUri ? new URL(request.redirectUri).host : null;
  } catch {
    returnsTo = null;
  }

  return (
    <ConsentView
      connector={connectorApp(request.redirectUri)}
      clientName={request.client.name}
      email={user.email}
      returnsTo={returnsTo}
      authorizationId={authorizationId}
      action={decideOAuthConsent}
    />
  );
}
