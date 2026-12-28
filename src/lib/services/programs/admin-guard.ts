import { cache } from "react";
import { redirect, notFound } from "next/navigation";
import { loginRedirectPath } from "@/lib/auth/request-path";
import { createAdminClient, type AdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Every admin write re-checks the session.
 *
 * The spec's original design was an emailed approve/reject link. Even there it
 * said the link is "a shortcut to a page, not the authorization itself" — so
 * the check lives here, on the action, and a leaked URL can no more approve a
 * claim than a stranger walking past a screen can.
 *
 * `is_admin` is a real column on `users` with a `false` default; it is not
 * inferred from an email domain.
 *
 * `cache()`d because one request can reach this several times — the upload
 * page's context read, then `loadAdminTournamentAction`, then the snapshot
 * loader inside it — and nothing in a request writes `is_admin` between those
 * reads, so the second and third are the same answer. The cache is
 * per-request: every server action is its own request and still re-checks.
 *
 * Two answers, not one: `{ ok: false, status: 401 }` is "no session" and
 * `{ ok: false, status: 403 }` is "signed in, not an admin", so an API route
 * can answer the status HTTP means. Server actions that only need yes/no use
 * `requireAdmin()` below, which is this with the reason dropped.
 */
export type AdminCheck =
  | { ok: true; id: string }
  | {
      ok: false;
      status: 401 | 403;
      /**
       * On a 403, the signed-in user the auth server just confirmed, so a
       * guard that goes on to ask something else about them (the label
       * guards) does not verify the session a second time. Never set on 401.
       */
      id?: string;
    };

export const checkAdmin = cache(async (): Promise<AdminCheck> => {
  const session = await readAdminSession();
  if (!session) return { ok: false, status: 401 };
  return session.isAdmin
    ? { ok: true, id: session.id }
    : { ok: false, status: 403, id: session.id };
});

/** The signed-in user as the admin gate and the admin header read them. */
export interface AdminSession {
  id: string;
  email: string;
  isAdmin: boolean;
  firstName: string | null;
  lastName: string | null;
  avatarPath: string | null;
}

/**
 * The one read behind both gates below and the header's viewer, so a page
 * that reaches several of them pays for it once. Null means no session.
 *
 * The auth check and the `users` row are read side by side, not one after the
 * other: everything on an admin page waits for this. `getClaims()` supplies
 * the id to start the row read with, and nothing more. `getUser()`, which
 * asks the auth server, still decides who is signed in: the row counts only
 * when it is that user's, and is read again when it is not.
 */
export const readAdminSession = cache(
  async (): Promise<AdminSession | null> => {
    const supabase = await createClient();
    const readRow = async (id: string) =>
      (
        await supabase
          .from("users")
          .select("is_admin, first_name, last_name, avatar_path")
          .eq("id", id)
          .maybeSingle()
      ).data;

    const claimedId = await supabase.auth.getClaims().then(
      ({ data }) => data?.claims.sub ?? null,
      () => null,
    );
    const [
      {
        data: { user },
      },
      claimedRow,
    ] = await Promise.all([
      supabase.auth.getUser(),
      claimedId ? readRow(claimedId) : null,
    ]);
    if (!user) return null;

    const row = user.id === claimedId ? claimedRow : await readRow(user.id);
    return {
      id: user.id,
      email: user.email ?? "",
      isAdmin: row?.is_admin === true,
      firstName: row?.first_name ?? null,
      lastName: row?.last_name ?? null,
      avatarPath: row?.avatar_path ?? null,
    };
  },
);

/** `checkAdmin()` as yes/no: the actor, or `null` for either refusal. */
export async function requireAdmin(): Promise<{ id: string } | null> {
  const check = await checkAdmin();
  return check.ok ? { id: check.id } : null;
}

/**
 * Same gate as `admin/layout.tsx`, for a server component or loader that is
 * already inside that layout's tree.
 *
 * Defense in depth, not trust in the caller: Next.js does not guarantee a
 * layout has actually run before a nested loader does, so this re-derives the
 * same two outcomes the layout enforces rather than assuming them. No
 * session is genuinely a session problem, so it goes to login (with `?next=`
 * set to the page asked for) exactly like the layout does; a signed-in
 * non-admin gets `notFound()` — a 403 would
 * confirm the route exists and is worth probing, where a 404 says nothing.
 *
 * `cache()`d because the layout and every loader nested under it (e.g.
 * `getAdminTeam`) call this once per request — without memoizing, that is two
 * `users` round trips (one here, one inside the loader) for a check with no
 * arguments to vary on.
 */
export const requireAdminOrNotFound = cache(
  async (): Promise<{ id: string }> => {
    const session = await readAdminSession();

    // Back to the page that was asked for once signed in: the internal review
    // emails link straight to `/admin/requests?id=…`, and a bare `/login`
    // dropped the admin on the personal dashboard instead.
    if (!session) redirect(await loginRedirectPath("/admin"));

    if (!session.isAdmin) notFound();

    return { id: session.id };
  },
);

// ── Labelling: admin or assigned labeller ──────────────────────────────────

export type LabelActorKind = "admin" | "labeller";
/** Who may work a labelling session: an admin, or the labeller it is assigned to. */
export interface LabelActor {
  id: string;
  kind: LabelActorKind;
}

/**
 * The session a label write names, for `requireLabelActor`. Only the row
 * columns the gate reads; `label-actor.ts` resolves a point or shot to one.
 */
interface LabelSessionGateRow {
  assigned_to: string | null;
  status: string;
}

/** What `requireLabelActor` needs; specs pass fakes. */
export interface LabelActorDependencies {
  checkAdmin: () => Promise<AdminCheck>;
  createClient: () => Promise<{
    auth: {
      getUser: () => Promise<{
        data: { user: { id: string } | null };
      }>;
    };
  }>;
  createAdminClient: () => AdminClient;
  /**
   * Told when the labeller's row or the session could not be read, which is
   * otherwise answered `null` like a refusal. It may throw instead.
   */
  onReadError?: (message: string) => void;
}
export const defaultLabelActorDependencies: LabelActorDependencies = {
  checkAdmin,
  createClient,
  createAdminClient,
};

/**
 * The labelling console's gate, where every label service used to ask
 * `requireAdmin()` alone.
 *
 * An admin is `kind: "admin"` on any session, decided by `checkAdmin()` with
 * no session read — the console they already hold works every match. Anyone
 * else must be a labeller (`users.is_labeller`, read service-role: the column
 * has no client grant, so a user cannot read — or write — their own) AND the
 * session must be assigned to them AND still `labelling`. A `submitted`
 * session is out of the labeller's hands until an admin reopens it, and a
 * `complete` one is frozen for everyone, so both refuse here before the
 * service's own `checkSessionOpen` would.
 *
 * Every refusal is `null`, never a throw: the services turn it into the one
 * sentence they already show (`ACTOR_REQUIRED`). Not `cache()`d: the admin
 * branch is cached through `checkAdmin()`, and the labeller branch varies on
 * `sessionId` — a server action is one request working one session, so a
 * second read in the same request is the rare case, not the common one.
 */
export async function requireLabelActor(
  sessionId: string,
  deps: LabelActorDependencies = defaultLabelActorDependencies,
): Promise<LabelActor | null> {
  return adminOrAssignedLabeller(sessionId, deps, ["labelling"]);
}

/**
 * The shared half of `requireLabelActor` and `requireLabelReader`: an admin
 * on `checkAdmin()` alone, else a labeller the session is assigned to whose
 * status is one of `statuses`. Every refusal is `null`.
 */
async function adminOrAssignedLabeller(
  sessionId: string,
  deps: LabelActorDependencies,
  statuses: readonly string[],
): Promise<LabelActor | null> {
  const check = await deps.checkAdmin();
  if (check.ok) return { id: check.id, kind: "admin" };
  // No session at all: nothing to look up a labeller for.
  if (check.status === 401) return null;
  if (!sessionId) return null;

  // `checkAdmin` has already had the auth server confirm who this is; ask
  // again only when it did not say (a caller's own stand-in for it).
  const userId = check.id ?? (await verifiedUserId(deps));
  if (!userId) return null;

  const admin = deps.createAdminClient();
  const [labeller, session] = await Promise.all([
    admin
      .from("users")
      .select("is_labeller")
      .eq("id", userId)
      .maybeSingle<{ is_labeller: boolean }>(),
    admin
      .from("label_sessions")
      .select("assigned_to, status")
      .eq("id", sessionId)
      .maybeSingle<LabelSessionGateRow>(),
  ]);
  const failed = labeller.error ?? session.error;
  if (failed) {
    deps.onReadError?.(failed.message);
    return null;
  }
  if (labeller.data?.is_labeller !== true) return null;
  if (!session.data) return null;
  if (session.data.assigned_to !== userId) return null;
  if (!statuses.includes(session.data.status)) return null;

  return { id: userId, kind: "labeller" };
}

async function verifiedUserId(
  deps: Pick<LabelActorDependencies, "createClient">,
): Promise<string | null> {
  const supabase = await deps.createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user?.id ?? null;
}

/**
 * The labeller's console page's READ gate — `requireLabelActor`'s twin for
 * looking, not writing. Same answers, one difference: a labeller may also
 * open their own session once it is `submitted`, read-only, to see what they
 * handed in. Admin on any session; otherwise `is_labeller` AND
 * `assigned_to = uid` AND status `labelling` or `submitted`. A `complete`
 * session, someone else's, or a non-labeller is `null` — the page answers
 * `notFound()`.
 *
 * Only ever a page gate. Every write still goes through `requireLabelActor`
 * (T3), which refuses a submitted session, so what this admits beyond it can
 * be looked at and nothing more.
 */
export async function requireLabelReader(
  sessionId: string,
  deps: LabelActorDependencies = defaultLabelActorDependencies,
): Promise<LabelActor | null> {
  return adminOrAssignedLabeller(sessionId, deps, ["labelling", "submitted"]);
}

// ── The /label area: admin or any labeller ─────────────────────────────────

/** What `requireLabelViewerOrNotFound` needs; specs pass fakes. */
export interface LabelViewerDependencies {
  /**
   * Who the auth server says is signed in, when something in this request
   * has already asked it. Left out, the gate asks through `createClient`.
   */
  verifiedUser?: () => Promise<{ id: string } | null>;
  createClient: LabelActorDependencies["createClient"];
  createAdminClient: () => AdminClient;
  loginRedirectPath: (fallback: string) => Promise<string>;
  redirect: (path: string) => never;
  notFound: () => never;
}
export const defaultLabelViewerDependencies: LabelViewerDependencies = {
  // The same verification `checkAdmin` reads, so a page whose own gate goes
  // on to `requireLabelReader` asks the auth server once, not twice.
  verifiedUser: () => readAdminSession(),
  createClient,
  createAdminClient,
  loginRedirectPath,
  redirect,
  notFound,
};

/**
 * The `/label` area's gate — `requireAdminOrNotFound`'s twin for the
 * labeller's own pages, written once and re-run by every loader beneath
 * `label/layout.tsx` for the same reason the admin one is: Next.js does not
 * promise the layout ran first.
 *
 * No session goes to login with `?next=` set to the page asked for; signed in
 * but neither an admin nor a labeller is `notFound()`, never a 403, so the
 * route's existence is not confirmed to someone probing it. Both flags are
 * read service-role from the caller's own row, keyed by the id
 * `auth.getUser()` verified: `is_labeller` has no client grant, and nothing a
 * client sends can name a different user.
 *
 * Unlike `requireLabelActor`, this asks nothing about a session — it decides
 * who may see the area at all. Which sessions they then see is the loader's
 * business (`listAssignedLabelSessions`), and every write still goes through
 * `requireLabelActor`.
 *
 * `cache()`d: the layout and the page each call it once per request.
 */
export const requireLabelViewerOrNotFound = cache(
  async (
    deps: LabelViewerDependencies = defaultLabelViewerDependencies,
  ): Promise<LabelActor> => {
    const userId = deps.verifiedUser
      ? (await deps.verifiedUser())?.id
      : await verifiedUserId(deps);
    if (!userId) return deps.redirect(await deps.loginRedirectPath("/label"));

    const { data, error } = await deps
      .createAdminClient()
      .from("users")
      .select("is_admin, is_labeller")
      .eq("id", userId)
      .maybeSingle<{ is_admin: boolean | null; is_labeller: boolean | null }>();

    // A failed read is treated as no flags: the gate fails closed.
    if (error || !data) return deps.notFound();
    if (data.is_admin === true) return { id: userId, kind: "admin" };
    if (data.is_labeller === true) return { id: userId, kind: "labeller" };
    return deps.notFound();
  },
);
