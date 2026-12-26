"use server";

import { createHash, randomBytes } from "node:crypto";
import { after } from "next/server";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  sendEmail,
  claimVerifyAddressEmail,
  inviteRequestReceivedEmail,
  joinRequestOwnerNoticeEmail,
  unlistedProgramReceivedEmail,
} from "@/lib/services/email";
import { programDisplayName } from "@/lib/data/programs-server";
import { toGenderedSquad } from "@/lib/data/squad";
import { checkClaimEmail } from "./domain-match";
import { tooLong } from "./form-limits";
import { toClaimRole, type ClaimRoleValue } from "./claim-roles";
import { nextClaimStatus, reviewReason, type ClaimStatus } from "./claim-state";
import { getProgramOwner } from "./program-owner";
import { TERMS_NOT_ACCEPTED_SQLSTATE } from "./pilot-terms";
import { termsRefusal } from "./pilot-terms-server";
import { wantsNotification } from "@/lib/services/notifications/should-notify";
import { notifyAdminsReviewNeeded } from "@/lib/services/notifications/admin-review-mail";
import {
  notifyProgramWentLive,
  shouldAnnounceProgramLive,
} from "@/lib/services/notifications/program-live-mail";
import { requestOrigin } from "@/lib/request-origin";

export type ActionOutcome = { ok: true } | { ok: false; error: string };

/** `startClaim`'s answer: the program's id rides along for analytics only. */
export type StartClaimOutcome =
  { ok: true; programId: string } | { ok: false; error: string };

/**
 * Where a half-finished claim lives between submitting the form and clicking
 * the emailed link.
 *
 * This was an httpOnly cookie, which meant the program key existed in exactly
 * one browser. A coach filling the form on a laptop and opening the mail on a
 * phone got "We lost track of which program" — the ordinary way people do this,
 * failing at the last step.
 *
 * So it lives server-side, and the emailed link now works from any device.
 * `pending_claims` has no constraint on the program, which is what keeps this
 * from reopening the denial of service the cookie was introduced to fix — see
 * the migration for the full argument.
 *
 * One address maps to more than one row, on purpose. The table is carved into
 * SLOTS by `pending_claims_email_claimant_key`: one anonymous slot per email
 * (`claimant_user_id` NULL — the signed-out flow's) plus one slot per
 * (email, claimant) pair (each signed-in account's own). Every start upserts
 * `onConflict: "email,claimant_user_id"`, so a start can only ever create or
 * replace ITS OWN slot — a signed-in stranger physically cannot displace a
 * mailbox owner's in-flight anonymous claim, which was the standing denial of
 * service when email alone was the key.
 *
 * Not Supabase user metadata: `signInWithOtp`'s `data` is applied on user
 * CREATION and is silently dropped for anyone who already has an account.
 */
const PENDING_CLAIM_TTL_HOURS = 24; // matches the link's own life

/**
 * Throttles for the SIGNED-IN start and resend only. The signed-out path
 * inherits Supabase's per-address and per-IP OTP limits with its magic link;
 * the signed-in path mails through our own sender, which imposes none — so
 * the limits are ours. One send per address per minute, and at most this many
 * live pending claims per account, bound how much mail one session can cause.
 */
const SIGNED_IN_RESEND_COOLDOWN_MS = 60_000;
const SIGNED_IN_MAX_ACTIVE_CLAIMS = 5;

interface PendingClaim {
  programKey: string;
  fullName: string;
  role: string;
  email: string;
}

/**
 * The one call to Supabase that actually mails a link, shared by `startClaim`
 * and `resendClaim` so "reuses the OTP send path" is literally true rather
 * than two copies that quietly drift apart.
 */
async function sendClaimOtp(
  supabase: Awaited<ReturnType<typeof createClient>>,
  email: string,
) {
  return supabase.auth.signInWithOtp({
    email,
    options: {
      // The claimant becomes the owner, so they need the account either way.
      shouldCreateUser: true,
      // `/confirm` already exchanges the code and creates the `users` profile
      // row; this rides that rather than adding a second callback. The origin
      // is the request's, like every other `redirectTo` in the app: Supabase
      // only honours allow-listed redirect URLs, so this is the person's own
      // server — a dev worktree on :3002 included — not a `Host` an attacker
      // could point somebody else at.
      emailRedirectTo: `${await requestOrigin()}/confirm?next=/claim/verify`,
    },
  });
}

/**
 * Begin a claim. Creates no CLAIM, and touches no program.
 *
 * That distinction is the entire point. This action is reachable without an
 * account — it has to be, since you pick your program before you have one — and
 * the earlier version inserted a `program_claims` row on submit. Combined with
 * `program_claims_one_open_per_program`, a script walking the 1,940 program
 * keys (enumerable through the public search endpoint) would have parked an
 * open claim on every program and blocked every legitimate claimant. Moving the
 * `programs.status` write out was not enough; the row itself was the problem.
 *
 * So the order is inverted: prove you can read the address, THEN create the
 * claim. Supabase Auth rate-limits OTP sends per address and per IP, so the
 * throttle this action always needed comes with it.
 *
 * The one row this DOES write is `pending_claims`, which carries the program
 * key across to the emailed link. It is not a claim and it has no constraint on
 * the program, so no number of them blocks anybody — see the migration.
 */
export async function startClaim(input: {
  programKey: string;
  fullName: string;
  role: string;
  email: string;
}): Promise<StartClaimOutcome> {
  const long = tooLong(input);
  if (long) return { ok: false, error: long };

  const fullName = input.fullName.trim();
  const email = input.email.trim().toLowerCase();

  if (!fullName) return { ok: false, error: "Add your name." };
  if (!email) return { ok: false, error: "Add an email address." };

  // Read-only: confirms the program exists and is free before mailing anybody.
  // A claimant should not receive a link to set up a program somebody else
  // finished claiming while they filled the form in.
  const db = createAdminClient();
  const { data: program } = await db
    .from("programs")
    .select("id, status, school_name, team")
    .eq("program_key", input.programKey)
    .maybeSingle();

  if (!program) return { ok: false, error: "We could not find that program." };
  if (program.status !== "unclaimed") {
    return {
      ok: false,
      error: "Someone has already started setting up this program.",
    };
  }

  const supabase = await createClient();

  // Signed in? Then the OTP below is the wrong tool: `shouldCreateUser: true`
  // would mint a fresh identity for the school address — or hand the session
  // to an existing one — and the program would land on an account the coach
  // never uses. The account they are holding is the account that must own the
  // program, so the mailbox is proven with a claim-scoped emailed token
  // instead; see `startClaimSignedIn`. The branch is decided by `getUser()`,
  // which verifies the session against the auth server — nothing the client
  // posts can steer it.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    const outcome = await startClaimSignedIn(
      db,
      user,
      { programKey: input.programKey, fullName, role: input.role, email },
      programDisplayName(
        program.school_name as string,
        program.team as string | null,
      ),
    );
    return outcome.ok ? { ok: true, programId: program.id as string } : outcome;
  }

  const { error } = await sendClaimOtp(supabase, email);

  if (error) {
    console.error("[claim] could not send the link", { error: error.message });
    // Supabase returns the same shape for "rate limited" as for a bad address;
    // saying so plainly beats a generic failure the claimant cannot act on.
    return {
      ok: false,
      error:
        "We could not send the link. Check the address, or try again in a minute.",
    };
  }

  // AFTER the send, deliberately. Row creation is then gated by Supabase's
  // email rate limit and its per-address and per-IP OTP throttles — pending
  // claims cannot be created faster than mail actually goes out.
  const expiresAt = new Date(
    Date.now() + PENDING_CLAIM_TTL_HOURS * 60 * 60 * 1000,
  );

  const { error: pendingError } = await db.from("pending_claims").upsert(
    {
      email,
      program_key: input.programKey,
      full_name: fullName,
      role: input.role,
      created_at: new Date().toISOString(),
      expires_at: expiresAt.toISOString(),
      // The NULL claimant is not an omission — it is this row's identity.
      // Together with the conflict target below it aims the write at the
      // email's one ANONYMOUS slot: `pending_claims_email_claimant_key` is
      // NULLS NOT DISTINCT, so (email, NULL) collides with (email, NULL) and
      // nothing else. A signed-in claimant's row for the same address is a
      // different key entirely — this statement can neither inherit its
      // binding (the old lockout) nor overwrite it. Within the anonymous
      // slot, last start wins, as it always has: one mailbox, one anonymous
      // claim, and the mailbox owner — the only party who can complete it —
      // decides which link is live. The token columns stay null to satisfy
      // `pending_claims_binding_all_or_nothing`: anonymous rows carry no
      // binding at all.
      claimant_user_id: null,
      token_hash: null,
      token_program_key: null,
    },
    { onConflict: "email,claimant_user_id" },
  );

  if (pendingError) {
    // The link is already gone, so failing here would strand a claimant who has
    // a working email in front of them. Report it rather than pretending: the
    // link will land on "start again", which is recoverable and honest.
    console.error("[claim] could not record the pending claim", {
      error: pendingError.message,
    });
    return {
      ok: false,
      error: "We could not start that setup. Try again in a moment.",
    };
  }

  // Opportunistic sweep. There is no scheduled job on this project, and this is
  // the only path that creates these rows, so it is the natural place.
  await db
    .from("pending_claims")
    .delete()
    .lt("expires_at", new Date().toISOString());

  return { ok: true, programId: program.id as string };
}

/**
 * The signed-in variant of `startClaim`. Same shape — prove the mailbox, THEN
 * create the claim — different proof.
 *
 * A magic link here would switch or mint identities, so instead a 256-bit
 * token goes to the school address and only its SHA-256 hash is stored, next
 * to the claimant's user id — written from the verified session, never
 * accepted from the form. Finishing the claim (`completeClaimWithToken`)
 * demands both halves: the token, which only the school mailbox received, and
 * a session for the account recorded here. Forwarded to anyone else, the link
 * is inert; without the link, the account can do nothing. Not module state and
 * not a cookie, for the same cross-device reason as the signed-out path — the
 * link must work from any device the coach can sign in on.
 *
 * Like the signed-out start, the upsert writes the ENTIRE row — but only the
 * caller's OWN (email, claimant) slot. A start never inherits another
 * start's binding and never displaces another party's: restarting replaces
 * this account's previous link for the address, and the superseded token
 * dies with its hash, while the anonymous slot and every other account's
 * slot stay exactly as their owners left them.
 *
 * Deliberately not exported: this is a branch of `startClaim`, not an action a
 * client may target with a claimant id of its choosing.
 */
async function startClaimSignedIn(
  db: ReturnType<typeof createAdminClient>,
  user: User,
  pending: PendingClaim,
  programName: string,
): Promise<ActionOutcome> {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  // Throttle one: a live link to this address from THIS account, sent less
  // than a minute ago, means wait — matching the resend timer the check-email
  // screen shows. Scoped to the caller's own slot, for two reasons at once:
  // other slots under the address are none of this start's business (it
  // cannot write them, so their clocks are irrelevant), and an answer keyed
  // on anyone else's row was an existence oracle — any signed-in caller could
  // probe "is this address mid-claim" by reading which error came back. Every
  // fact this returns is now about a row the caller's own session created.
  const { data: existing } = await db
    .from("pending_claims")
    .select("created_at, expires_at")
    .eq("email", pending.email)
    .eq("claimant_user_id", user.id)
    .maybeSingle();

  if (
    existing &&
    new Date(existing.expires_at as string).getTime() > now &&
    now - new Date(existing.created_at as string).getTime() <
      SIGNED_IN_RESEND_COOLDOWN_MS
  ) {
    return {
      ok: false,
      error:
        "We just sent a link to that address. Give it a minute, then try again.",
    };
  }

  // Throttle two: a cap on live pending claims per account, so one session
  // cannot fan mail out across the directory.
  const { count } = await db
    .from("pending_claims")
    .select("email", { count: "exact", head: true })
    .eq("claimant_user_id", user.id)
    .gt("expires_at", nowIso);

  if ((count ?? 0) >= SIGNED_IN_MAX_ACTIVE_CLAIMS) {
    return {
      ok: false,
      error:
        "You have several setups waiting on their links already. Finish one, or let one expire, then try again.",
    };
  }

  // The token rides only in the email; the database keeps the hash. A dump of
  // `pending_claims` therefore completes nothing — same posture as Supabase's
  // own OTP storage.
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const expiresAt = new Date(now + PENDING_CLAIM_TTL_HOURS * 60 * 60 * 1000);

  // Row BEFORE mail — the opposite order to the signed-out path, and for the
  // same underlying reason: the link must never be somewhere the row isn't.
  // There the row rides behind Supabase's throttled send; here the send is
  // ours, so the hash has to exist before the only copy of the token leaves.
  const { error: pendingError } = await db.from("pending_claims").upsert(
    {
      email: pending.email,
      program_key: pending.programKey,
      full_name: pending.fullName,
      role: pending.role,
      claimant_user_id: user.id,
      token_hash: tokenHash,
      // In the SAME statement as the hash, always. This is what lets
      // completion prove the token it holds was issued for the program it is
      // about to hand over: `pending_claims_binding_all_or_nothing` pins it
      // to `program_key`, and `complete_program_claim_with_token` re-checks
      // the equality before writing anything. A later upsert that moved this
      // row to a different program necessarily rewrote or cleared the token
      // with it — so a genuine link can never be redirected onto a program
      // its recipient did not ask for.
      token_program_key: pending.programKey,
      created_at: nowIso,
      expires_at: expiresAt.toISOString(),
    },
    // The caller's OWN slot — (email, claimant_user_id), with the id written
    // from the verified session above. Starting over for a different program
    // replaces this account's claim on this address and nothing else: the
    // anonymous slot a signed-out claimant may be mid-flight on, and every
    // other account's slot, are different keys this statement cannot reach.
    { onConflict: "email,claimant_user_id" },
  );

  if (pendingError) {
    console.error("[claim] could not record the pending claim", {
      error: pendingError.message,
    });
    return {
      ok: false,
      error: "We could not start that setup. Try again in a moment.",
    };
  }

  const sent = await sendEmail(
    claimVerifyAddressEmail({
      to: pending.email,
      programName,
      accountEmail: user.email ?? "your signed-in account",
      token,
    }),
  );

  if (!sent.ok) {
    // Take the row back out: leaving it would start the one-minute cooldown
    // for a link that never left, and the claimant is standing right here.
    await db
      .from("pending_claims")
      .delete()
      .eq("email", pending.email)
      .eq("token_hash", tokenHash);
    console.error("[claim] could not send the verification link", {
      error: sent.error,
    });
    return {
      ok: false,
      error:
        "We could not send the link. Check the address, or try again in a minute.",
    };
  }

  // Exactly one live link per account per program. "Use a different address"
  // writes a second slot, and the first address's link would otherwise stay
  // live for a day: open it later in this session and the claim settles on the
  // address the coach abandoned. After the send, so a failed send keeps the
  // only link they have. Scoped to this account's rows, like everything here.
  await db
    .from("pending_claims")
    .delete()
    .eq("claimant_user_id", user.id)
    .eq("program_key", pending.programKey)
    .neq("email", pending.email);

  // The same opportunistic sweep the signed-out path runs.
  await db
    .from("pending_claims")
    .delete()
    .lt("expires_at", new Date().toISOString());

  return { ok: true };
}

/**
 * Re-send the link for a claim `startClaim` already began.
 *
 * Reachable the same way `startClaim` is — no session, no account, just
 * whatever the check-email URL carries (`to` and `program`) — so it gets the
 * same treatment: read before mailing, mail before writing.
 *
 * The one thing it must NOT do is answer "does this address have a claim
 * pending on this program". The check-email page is a plain GET reachable
 * for any `to`/`program` pair without ever having submitted the setup form,
 * so unlike the program lookup below — whose status is already public on the
 * program's own status page — a row match here is per-address information
 * nothing else in the flow reveals.
 *
 * That is why the OTP send below runs UNCONDITIONALLY once the program
 * itself checks out, whether or not a matching `pending_claims` row exists.
 * A response that only mails — and only pays the latency of an outbound
 * call to Supabase Auth — on a genuine match would leak the same fact two
 * ways at once: a different result AND a slower one. Mailing unconditionally
 * closes both, and it is not new exposure: `startClaim` already sends a bare
 * OTP link to any address paired with any program key, no session required
 * (see the `pending_claims` migration's own note that this is inherent to
 * magic links).
 *
 * The row itself stays conditional on a genuine match — but that condition
 * is expressed as ONE `UPDATE ... WHERE email = $1 AND program_key = $2 AND
 * expires_at >= now()`, issued every time, never skipped by a branch. There
 * is deliberately no separate `pending_claims` read before it: a lookup
 * followed by "run the write, or don't" reopens exactly the timing gap the
 * unconditional send above closed, just one query cheaper. Letting the
 * WHERE clause alone decide what it touches — one row, or none — costs the
 * same either way, so the two outcomes are indistinguishable again.
 */
export async function resendClaim(input: {
  programKey: string;
  email: string;
}): Promise<ActionOutcome> {
  const long = tooLong(input);
  if (long) return { ok: false, error: long };

  const email = input.email.trim().toLowerCase();
  if (!email) return { ok: false, error: "Add an email address." };
  if (!input.programKey)
    return { ok: false, error: "We could not find that program." };

  // Read-only, same as startClaim's own program check, and for the same
  // reason: don't mail a link into a claim that can no longer be finished.
  // This is safe to answer plainly regardless of the address — the program's
  // status is already visible on /claim/[programKey].
  const db = createAdminClient();
  const { data: program } = await db
    .from("programs")
    .select("status, school_name, team")
    .eq("program_key", input.programKey)
    .maybeSingle();

  if (!program) return { ok: false, error: "We could not find that program." };
  if (program.status !== "unclaimed") {
    return {
      ok: false,
      error: "Someone has already started setting up this program.",
    };
  }

  const supabase = await createClient();

  // The same fork `startClaim` makes, decided by the same verified call. A
  // signed-in claimant's link is OUR token mail; re-sending Supabase's magic
  // link instead would, on click, exchange their session for the school
  // address — the exact identity switch the signed-in path exists to prevent.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    return resendClaimSignedIn(db, user, {
      email,
      programKey: input.programKey,
      programName: programDisplayName(
        program.school_name as string,
        program.team as string | null,
      ),
    });
  }

  const { error } = await sendClaimOtp(supabase, email);

  if (error) {
    console.error("[claim] could not resend the link", {
      error: error.message,
    });
    // Same shape as startClaim's own failure: plain, actionable, and not
    // pretending the countdown succeeded when it did not.
    return {
      ok: false,
      error:
        "We could not send the link. Check the address, or try again in a minute.",
    };
  }

  // AFTER the send, same ordering as startClaim: the row's life only extends
  // once mail has actually gone out. Unconditional, single-statement update
  // — see the doc comment above for why there is no preceding read. A miss
  // (wrong program, expired, or no row at all) simply affects zero rows;
  // single-use semantics for the eventual completion are unaffected either
  // way, since completeClaim still deletes the row exactly once regardless
  // of how many times the link inside it was re-sent.
  const expiresAt = new Date(
    Date.now() + PENDING_CLAIM_TTL_HOURS * 60 * 60 * 1000,
  );
  const { error: pendingError } = await db
    .from("pending_claims")
    .update({ expires_at: expiresAt.toISOString() })
    .eq("email", email)
    .eq("program_key", input.programKey)
    // Only rows the signed-out flow itself created. A bound row belongs to
    // the account that started it; extending its life from a sessionless call
    // was pure attacker value — prolong a binding you don't own — and no
    // claimant value, since the signed-in resend above serves the row's
    // actual owner. The response is the unconditional `ok` either way, so
    // the narrower WHERE leaks nothing the wider one didn't.
    .is("claimant_user_id", null)
    .gte("expires_at", new Date().toISOString());

  if (pendingError) {
    console.error("[claim] could not extend the pending claim", {
      error: pendingError.message,
    });
    return {
      ok: false,
      error: "We could not start that setup. Try again in a moment.",
    };
  }

  return { ok: true };
}

/**
 * Re-send for a claim the SIGNED-IN path started.
 *
 * Serves only rows bound to the calling account. That scoping is what makes
 * the differentiated answers below safe where `resendClaim`'s signed-out
 * branch must stay unconditional: every fact this returns is about a row the
 * caller's own session created. Rows bound to someone else, rows the
 * signed-out flow made, and rows that never existed all collapse into the
 * same "start again" — a probe learns nothing that is not already its own.
 *
 * Each send ROTATES the token: the new hash lands in the same guarded UPDATE
 * that bumps the clock, so exactly one link is ever live and the superseded
 * one dies with its hash. Binding columns are untouched — the row stays the
 * same claimant's, for the same program, which is why this cannot re-open
 * the start-path hijack. `created_at` doubles as the last-send marker, which
 * is what the cooldown reads.
 *
 * Not exported, same as `startClaimSignedIn`: a branch, not a target.
 */
async function resendClaimSignedIn(
  db: ReturnType<typeof createAdminClient>,
  user: User,
  input: { email: string; programKey: string; programName: string },
): Promise<ActionOutcome> {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  const { data: row } = await db
    .from("pending_claims")
    .select("created_at, expires_at")
    .eq("email", input.email)
    .eq("program_key", input.programKey)
    .eq("claimant_user_id", user.id)
    .maybeSingle();

  if (!row || new Date(row.expires_at as string).getTime() <= now) {
    return {
      ok: false,
      error:
        "That setup is no longer waiting on a link. Start it again from the program page.",
    };
  }

  if (
    now - new Date(row.created_at as string).getTime() <
    SIGNED_IN_RESEND_COOLDOWN_MS
  ) {
    return {
      ok: false,
      error:
        "We just sent a link to that address. Give it a minute, then try again.",
    };
  }

  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const expiresAt = new Date(now + PENDING_CLAIM_TTL_HOURS * 60 * 60 * 1000);

  // Hash BEFORE mail, same as the start. The WHERE repeats every condition
  // the read used, so a row re-bound or spent between the two matches
  // nothing and nothing is sent — `.select()` is how we know which happened.
  const { data: rotated, error: rotateError } = await db
    .from("pending_claims")
    .update({
      token_hash: tokenHash,
      created_at: nowIso,
      expires_at: expiresAt.toISOString(),
    })
    .eq("email", input.email)
    .eq("program_key", input.programKey)
    .eq("claimant_user_id", user.id)
    .gte("expires_at", nowIso)
    .select("email");

  if (rotateError || !rotated?.length) {
    if (rotateError) {
      console.error("[claim] could not rotate the pending claim", {
        error: rotateError.message,
      });
    }
    return {
      ok: false,
      error: "We could not start that setup. Try again in a moment.",
    };
  }

  const sent = await sendEmail(
    claimVerifyAddressEmail({
      to: input.email,
      programName: input.programName,
      accountEmail: user.email ?? "your signed-in account",
      token,
    }),
  );

  if (!sent.ok) {
    // The rotation already retired the previous link, so there is nothing to
    // fall back to — and that is fine: the claimant is on the check-email
    // screen, and "in a minute" is exactly the cooldown that just restarted.
    console.error("[claim] could not resend the verification link", {
      error: sent.error,
    });
    return {
      ok: false,
      error: "We could not send the link. Try again in a minute.",
    };
  }

  return { ok: true };
}

export type CompleteClaimResult =
  | {
      ok: true;
      programKey: string;
      programId: string;
      schoolName: string;
      /** "mens" | "womens" — which of the two workspaces this claim made. */
      team: string;
      email: string;
      alreadyOwned: boolean;
      /**
       * The address is a recorded non-freemail contact for this exact program,
       * so the claim is live and no one has to look at it. Decides which screen
       * the claimant lands on, and it is the RPC's answer — never recomputed
       * here, because the contact list has no grants and must not leave the
       * database.
       */
      autoApproved: boolean;
    }
  | { ok: false; reason: ClaimFailure };

/**
 * Why a claim could not be finished.
 *
 * A code rather than a sentence, because the failure screen is reached by
 * redirect and the reason rides in the URL. Passing the copy itself would let
 * anyone hand a coach a link that renders whatever text they chose on our own
 * domain, under our logo. The copy lives in the screen; only the code travels.
 */
export type ClaimFailure =
  | "no-session"
  | "no-pending"
  | "expired"
  | "unknown-program"
  | "taken"
  | "failed"
  /**
   * No `pilot_terms_acceptances` row at the version THIS claim is made under
   * (`./pilot-terms.ts`). Both completions check that themselves before their
   * RPC (`termsRefusal`), and the RPCs raise `TERMS_NOT_ACCEPTED_SQLSTATE`
   * for a coach with no acceptance at any live version; either way the
   * pending claim is left intact for a retry after the coach accepts.
   */
  | "terms-not-accepted"
  // The two endings only the signed-in token path can reach.
  | "sign-in-first"
  | "wrong-account";

/** What `complete_program_claim` returns. One jsonb object, not a row. */
interface ClaimRpcResult {
  program_id: string;
  status: ClaimStatus;
  already_owned: boolean;
  contact_matched: boolean;
}

/**
 * Shared by `completeClaim` and `completeClaimWithToken` — both call one of
 * the two `complete_program_claim*` RPCs and end up holding the same three
 * things: its jsonb result, the program row, and the claimant's own submitted
 * name/role. This is the one piece of admin-notification wiring that reads
 * from all three, so it lives once here rather than twice.
 *
 * Fires ONLY when the claim landed somewhere a human has to look —
 * `status === "pending_review"` and `!contact_matched` (T17's own name for
 * that flag is `autoApproved`). Never on `objection_window`/`approved`
 * (`programStatusFor` already calls those "active" — nothing for an admin to
 * decide) and never on the `already_owned` branch, which inserted no new
 * `program_claims` row at all.
 *
 * Neither RPC returns the claim id — `pg_get_functiondef` shows both build
 * their `jsonb_build_object` from only `program_id` / `status` /
 * `already_owned` / `contact_matched`, and neither migration was in scope to
 * change for this task. So this re-reads `program_claims` the same way the
 * RPC itself already does for its OWN `already_owned` branch: newest row for
 * this exact (program, claimant) pair — safe because the RPC's insert and this
 * read are for the same claimant against the same program, and nothing else
 * writes a `program_claims` row for that pair between them.
 *
 * Deliberately does not wrap itself in `after()` — that decision belongs to
 * the caller, which knows whether a redirect is about to follow.
 */
async function notifyIfClaimNeedsReview(
  db: ReturnType<typeof createAdminClient>,
  rpc: Pick<ClaimRpcResult, "program_id" | "status" | "contact_matched"> | null,
  claimantUserId: string,
  claimantName: string,
  claimedEmail: string,
  programName: string,
  domainMatched: boolean,
): Promise<void> {
  if (!rpc) return;
  const autoApproved = rpc.contact_matched;
  if (rpc.status !== "pending_review" || autoApproved) return;

  const { data: claimRow } = await db
    .from("program_claims")
    .select("id")
    .eq("program_id", rpc.program_id)
    .eq("claimant_user_id", claimantUserId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!claimRow) return;

  await notifyAdminsReviewNeeded(db, {
    kind: "claim",
    id: claimRow.id as string,
    programName,
    claimantName,
    claimantEmail: claimedEmail,
    reason: reviewReason({
      domainMatched,
      // No `program_contacts` count is read on this path (only the RPC reads
      // it, to decide `contact_matched`, and that decision already came back
      // false or we would not be here). `reviewReason` only branches on
      // `announcedRecipients === 0` to tell "no contacts at all" apart from
      // "contacts exist but the domain didn't match" — passing 1 steps past
      // that branch so `domainMatched` decides instead, same precedent as
      // `admin-requests-server.ts`'s `toClaimRow`, which threads the same
      // placeholder through this helper for the same reason.
      announcedRecipients: 1,
      status: "pending_review",
    }),
  });
}

/**
 * The other half of the fork after a claim completes: did it land live on its
 * own? Decided on `status`, not `contact_matched` — see
 * `shouldAnnounceProgramLive`. Shared by `completeClaim` and
 * `completeClaimWithToken` so the two doors build the same event shape from
 * one place instead of each re-deriving it.
 */
async function announceIfProgramWentLive(
  rpc: Pick<ClaimRpcResult, "program_id" | "status" | "already_owned"> | null,
  claimantName: string,
  claimantEmail: string,
  programName: string,
): Promise<void> {
  if (!rpc || !shouldAnnounceProgramLive(rpc)) return;
  await notifyProgramWentLive({
    programId: rpc.program_id,
    programName,
    claimantName,
    claimantEmail,
    path: "auto",
  });
}

/**
 * Finish a claim after the emailed link is clicked.
 *
 * The domain check runs HERE, against the program row read from the database —
 * never against anything the form posted. The claim form's live inline note is
 * a courtesy that says what will probably happen; this decides what does.
 *
 * Which claim this is comes from the VERIFIED session address, so a link opened
 * on a phone finishes the claim started on a laptop, and there is still no id
 * anywhere for anyone to tamper with.
 */
export async function completeClaim(): Promise<CompleteClaimResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return { ok: false, reason: "no-session" };

  const email = (user.email ?? "").trim().toLowerCase();
  if (!email) return { ok: false, reason: "no-session" };

  const db = createAdminClient();

  // Looked up by the VERIFIED session address, never by anything in the URL.
  // That is what makes a server-side row safe where a URL parameter would not
  // be: there is no program key to swap on the way back.
  //
  // And ONLY the anonymous slot. An OTP session for this address is proof of
  // the mailbox itself, and the anonymous slot is the one row that proof
  // completes — rows other accounts bound to the same address complete
  // through their own emailed tokens (`completeClaimWithToken`) and are not
  // even visible here. That is the other half of the DoS fix: a stranger's
  // signed-in start used to overwrite THE row for the email and its binding
  // then turned this very lookup away (`no-pending`) for as long as the
  // stranger cared to repeat it. Now the proven mailbox owner's claim is a
  // row no stranger's statement can touch, so there is no foreign binding
  // left to guard against — the old claimant check fell out with it.
  const { data: row } = await db
    .from("pending_claims")
    .select("program_key, full_name, role, expires_at")
    .eq("email", email)
    .is("claimant_user_id", null)
    .maybeSingle();

  if (!row) return { ok: false, reason: "no-pending" };

  if (new Date(row.expires_at as string) < new Date()) {
    await db
      .from("pending_claims")
      .delete()
      .eq("email", email)
      .is("claimant_user_id", null);
    return { ok: false, reason: "expired" };
  }

  const pending: PendingClaim = {
    programKey: row.program_key as string,
    fullName: row.full_name as string,
    role: row.role as string,
    email,
  };
  const { data: program } = await db
    .from("programs")
    .select(
      "school_name, team, primary_domain, athletics_domains, domain_match_skips_review",
    )
    .eq("program_key", pending.programKey)
    .maybeSingle();

  if (!program) return { ok: false, reason: "unknown-program" };

  // The terms this claim is made under, for the program it is FOR. Asked
  // here and not only on the screens: this is a server action, so a browser
  // can call it without ever seeing `/claim/verify`'s detour, and the
  // database accepts either live version.
  const refusal = await termsRefusal(supabase, user.id, pending.programKey);
  if (refusal) return { ok: false, reason: refusal };

  // Against the verified session address, not the one typed into the form.
  const check = checkClaimEmail(email, program);

  // Through the service role, with the verified user passed explicitly — the
  // same shape as `complete_program_claim_with_token`. The function is not
  // executable by `authenticated`: it stores the three evidence arguments
  // below as given, and an admin reads them when deciding the claim, so they
  // may only ever come from this server code. It re-checks inside the
  // database that `p_claimed_email` is `p_claimant_user_id`'s own address.
  const { data, error } = await db.rpc("complete_program_claim", {
    p_claimant_user_id: user.id,
    p_program_key: pending.programKey,
    p_claimed_email: email,
    p_claimant_name: pending.fullName,
    p_claimant_role: pending.role,
    p_domain_matched: check.domainMatched,
    p_skips_manual_review: check.skipsManualReview,
    p_match_reason: check.reason,
  });

  if (error) {
    console.error("[claim] completion failed", { error: error.message });
    if (error.code === "23505") {
      return { ok: false, reason: "taken" };
    }
    if (error.code === TERMS_NOT_ACCEPTED_SQLSTATE) {
      return { ok: false, reason: "terms-not-accepted" };
    }
    return { ok: false, reason: "failed" };
  }

  // The OTP exchange that landed us here may have just created this account
  // (`shouldCreateUser: true` in `sendClaimOtp`), and a claim that COMPLETED
  // has answered first-run onboarding's questions. Stamp `users.onboarded_at`
  // only now, after the RPC has actually made the claim — never on the
  // early returns above. Stamping before those guards marked a claimant whose
  // claim then failed (expired, unknown program, taken) as permanently
  // onboarded: persona never captured, /onboarding unreachable, while the
  // failure screen told them nothing was created. This still runs before the
  // verify route's redirect (to /claim/ready or /claim/review), so a later
  // visit to /dashboard cannot bounce a real owner into /onboarding. The
  // write is a trusted server path holding the service role, scoped to the
  // session's own row and only when still null; it must never ride in auth
  // metadata, which any signUp() caller with the anon key can craft to
  // pre-stamp itself.
  const { error: stampError } = await db
    .from("users")
    .update({ onboarded_at: new Date().toISOString() })
    .eq("id", user.id)
    .is("onboarded_at", null);

  if (stampError) {
    // Best effort: a miss costs one redundant onboarding screen, not the claim.
    console.error("[claim] could not mark the claimant onboarded", {
      error: stampError.message,
    });
  }

  // Single use. Leaving it would let a second click re-run the RPC, which is
  // idempotent for the owner but would also keep a live row naming a program
  // the claimant already owns. Scoped to the anonymous slot this path just
  // spent — other accounts' claims on the same address are theirs to finish
  // or let expire.
  await db
    .from("pending_claims")
    .delete()
    .eq("email", email)
    .is("claimant_user_id", null);

  const rpc = data as ClaimRpcResult | null;

  // After the durable write, never before — the RPC above already inserted
  // the `program_claims` row and moved the program to `claim_pending`/`active`
  // by the time this runs. `after()` so the redirect to `/claim/review` (or
  // `/claim/ready`) is not held up waiting on mail to every admin.
  after(async () => {
    const programName = programDisplayName(
      program.school_name as string,
      program.team as string,
    );
    await notifyIfClaimNeedsReview(
      db,
      rpc,
      user.id,
      pending.fullName,
      email,
      programName,
      check.domainMatched,
    );
    await announceIfProgramWentLive(rpc, pending.fullName, email, programName);
  });

  return {
    ok: true,
    programKey: pending.programKey,
    programId: rpc?.program_id ?? "",
    schoolName: program.school_name as string,
    team: program.team as string,
    email,
    alreadyOwned: Boolean(rpc?.already_owned),
    // `contact_matched` is the decision; `status` is what it produced. Reading
    // the decision keeps this one line ahead of any future status the machine
    // grows.
    autoApproved: Boolean(rpc?.contact_matched),
  };
}

/**
 * Finish a SIGNED-IN claim after the emailed link is clicked.
 *
 * Two proofs, and both are required. The token — 256 bits, sent only to the
 * school address, matched here by hash — proves the mailbox. The session,
 * verified by `getUser()`, proves the person, and must be the same account
 * that started the claim. So a forwarded link completes nothing, a stolen
 * session completes nothing, and nothing in the URL selects WHOSE claim this
 * is or WHICH program it settles — the token merely proves possession of the
 * one email we sent, and the row it hashes to decided everything else when
 * the claim started.
 *
 * The reads here exist to compute the domain-match evidence and the screen
 * copy; the authoritative token, binding, issued-program and expiry checks
 * run AGAIN inside `complete_program_claim_with_token`, atomically with the
 * writes and the single-use delete. That RPC is executable by the service
 * role alone — it has no `auth.email()` gate of its own, so it must never be
 * reachable from a browser, with these or any arguments.
 */
export async function completeClaimWithToken(
  token: string,
): Promise<CompleteClaimResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Unlike the signed-out landing, no session here is an ordinary state — the
  // school mailbox is usually read on a device that has never seen this app.
  // The link stays live; the screen says to sign in and click it again.
  if (!user) return { ok: false, reason: "sign-in-first" };

  // Shape check only — a wrong token fails the hash lookup regardless. This
  // just keeps garbage from paying for a database round trip.
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) {
    return { ok: false, reason: "no-pending" };
  }
  const tokenHash = createHash("sha256").update(token).digest("hex");

  const db = createAdminClient();
  const { data: row } = await db
    .from("pending_claims")
    .select("email, program_key, claimant_user_id, expires_at, full_name, role")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (!row) return { ok: false, reason: "no-pending" };
  if (row.claimant_user_id !== user.id)
    return { ok: false, reason: "wrong-account" };
  if (new Date(row.expires_at as string) < new Date()) {
    // By hash, not by email: this token's row is the only one it may spend.
    // An email-wide delete here would let one expired signed-in link consume
    // the anonymous slot a signed-out claimant is still mid-flight on.
    await db.from("pending_claims").delete().eq("token_hash", tokenHash);
    return { ok: false, reason: "expired" };
  }

  const email = (row.email as string).trim().toLowerCase();

  const { data: program } = await db
    .from("programs")
    .select(
      "school_name, team, primary_domain, athletics_domains, domain_match_skips_review",
    )
    .eq("program_key", row.program_key)
    .maybeSingle();

  if (!program) return { ok: false, reason: "unknown-program" };

  // As in `completeClaim`: the terms of the program this token was issued
  // for, checked here because a browser can call this action directly.
  const refusal = await termsRefusal(
    supabase,
    user.id,
    row.program_key as string,
  );
  if (refusal) return { ok: false, reason: refusal };

  // Against the address the token proved — the school one — never the login
  // address the session happens to carry.
  const check = checkClaimEmail(email, program);

  const { data, error } = await db.rpc("complete_program_claim_with_token", {
    p_claimant_user_id: user.id,
    p_token_hash: tokenHash,
    p_domain_matched: check.domainMatched,
    p_skips_manual_review: check.skipsManualReview,
    p_match_reason: check.reason,
  });

  if (error) {
    console.error("[claim] signed-in completion failed", {
      error: error.message,
    });
    if (error.code === TERMS_NOT_ACCEPTED_SQLSTATE) {
      return { ok: false, reason: "terms-not-accepted" };
    }
    return { ok: false, reason: "failed" };
  }

  // Flow-control failures come back as a coded jsonb, re-checked atomically —
  // the reads above may be a resend or a click stale by the time the RPC runs.
  const rpc = data as (Partial<ClaimRpcResult> & { error?: string }) | null;
  if (rpc?.error) {
    const known: ClaimFailure[] = [
      "no-pending",
      "wrong-account",
      "expired",
      "unknown-program",
      "taken",
    ];
    return {
      ok: false,
      reason: known.includes(rpc.error as ClaimFailure)
        ? (rpc.error as ClaimFailure)
        : "failed",
    };
  }

  // Same stamp `completeClaim` applies, for the same reason: a claim that
  // COMPLETED has answered first-run onboarding's questions, and a completed
  // owner must never bounce into /onboarding on their next dashboard visit.
  // Most signed-in claimants predate this flow and are stamped already — the
  // `is null` guard makes that a no-op — but onboarding itself routes fresh
  // coaches here, and those arrive with the column still empty.
  const { error: stampError } = await db
    .from("users")
    .update({ onboarded_at: new Date().toISOString() })
    .eq("id", user.id)
    .is("onboarded_at", null);

  if (stampError) {
    // Best effort: a miss costs one redundant onboarding screen, not the claim.
    console.error("[claim] could not mark the claimant onboarded", {
      error: stampError.message,
    });
  }

  // After the durable write, never before — same reasoning as `completeClaim`
  // above, and the same reason this is `after()`-deferred: the redirect that
  // follows must not wait on mail to every admin.
  after(async () => {
    const result = rpc as ClaimRpcResult | null;
    const programName = programDisplayName(
      program.school_name as string,
      program.team as string,
    );
    await notifyIfClaimNeedsReview(
      db,
      result,
      user.id,
      row.full_name as string,
      email,
      programName,
      check.domainMatched,
    );
    await announceIfProgramWentLive(
      result,
      row.full_name as string,
      email,
      programName,
    );
  });

  return {
    ok: true,
    programKey: row.program_key as string,
    programId: rpc?.program_id ?? "",
    schoolName: program.school_name as string,
    team: program.team as string,
    email,
    alreadyOwned: Boolean(rpc?.already_owned),
    autoApproved: Boolean(rpc?.contact_matched),
  };
}

// ---------------------------------------------------------------------------
// The three requests that used to go nowhere
// ---------------------------------------------------------------------------

async function fileRequest(row: {
  kind: "invite_request" | "ownership_dispute" | "unlisted_program";
  programId?: string | null;
  email: string;
  name?: string | null;
  /**
   * Already allowlisted by the caller — this column is read back by admins,
   * so it takes one of the `CLAIM_ROLES` values or nothing, never free
   * text. `program_requests_role_check` enforces the same set in the database.
   */
  role?: ClaimRoleValue | null;
  note?: string | null;
  schoolName?: string | null;
  team?: string | null;
}): Promise<FileRequestOutcome> {
  const db = createAdminClient();
  const { data, error } = await db
    .from("program_requests")
    .insert({
      kind: row.kind,
      program_id: row.programId ?? null,
      email: row.email.trim().toLowerCase(),
      name: row.name?.trim() || null,
      role: row.role ?? null,
      note: row.note?.trim() || null,
      school_name: row.schoolName?.trim() || null,
      team: row.team ?? null,
    })
    .select("id")
    .single();

  if (error) {
    // The partial unique index collapses repeat clicks into the one row the
    // reviewer already has. Telling someone their second request "failed"
    // would be wrong — it is already filed. `created: false` is for the
    // caller's own bookkeeping (it decides whether a notice fires) and must
    // never surface to the requester — see `requestInvite`. `id: null`
    // alongside it: the row this collapsed into already got its own
    // admin-review notice when it was first created, and no caller reads
    // `id` without also checking `created`.
    if (error.code === "23505") return { ok: true, created: false, id: null };
    console.error("[claim] could not file request", {
      kind: row.kind,
      error: error.message,
    });
    return { ok: false, error: "We could not record that. Try again." };
  }
  return { ok: true, created: true, id: data.id as string };
}

/**
 * `ActionOutcome` plus two internal facts: did this call insert a row, or did
 * the unique index fold it into one already open, and — only when it inserted
 * one — that row's id. The public actions collapse this back to a plain
 * `ActionOutcome` before returning, so neither ever reaches the form; `id` is
 * for `notifyAdminsReviewNeeded`'s `?id=<id>` deep link alone.
 */
type FileRequestOutcome =
  | { ok: true; created: boolean; id: string | null }
  | { ok: false; error: string };

/**
 * Collapse the internal `created` flag: a caller that doesn't key behaviour
 * on it — everything but `requestInvite`'s owner notice — only ever learns
 * "recorded".
 */
function toActionOutcome(filed: FileRequestOutcome): ActionOutcome {
  return filed.ok ? { ok: true } : filed;
}

/** The bits of a program the request actions need, resolved from its key. */
async function programForKey(
  programKey: string,
): Promise<{ id: string; schoolName: string; team: string | null } | null> {
  const db = createAdminClient();
  const { data } = await db
    .from("programs")
    .select("id, school_name, team")
    .eq("program_key", programKey)
    .maybeSingle();

  if (!data) return null;
  return {
    id: data.id as string,
    schoolName: data.school_name as string,
    team: (data.team as string | null) ?? null,
  };
}

/** F3.3 / F3.4 — "Request an invite". Reaches the owner; queues nothing for you. */
export async function requestInvite(input: {
  programKey: string;
  email: string;
  name?: string;
  note?: string;
  /** One of `CLAIM_ROLES`, or absent. Anything else files as "no role". */
  role?: string;
}): Promise<ActionOutcome> {
  const long = tooLong(input);
  if (long) return { ok: false, error: long };

  const email = input.email.trim();
  if (!email)
    return { ok: false, error: "Add an email address so they can reply." };

  const program = await programForKey(input.programKey);
  if (!program) return { ok: false, error: "We could not find that program." };

  // The FILING is unchanged from before this email existed — same row, same
  // normalisation, same idempotent collapse of repeats — signed in or out.
  // Only the receipt below is new, and it is gated so it can change nothing
  // about how or when the row is written.
  const filed = await fileRequest({
    kind: "invite_request",
    programId: program.id,
    email,
    name: input.name,
    // Validated against the allowlist HERE, not trusted from the form. A value
    // off the list is not an error worth failing the request over — the field
    // is optional, so it degrades to the request that was always filed.
    role: toClaimRole(input.role),
    note: input.note,
  });

  if (!filed.ok) return filed;

  // The owner notice — the one email here that DOES key on whether a new row
  // was created, because that is the only thing that stops a resubmitted form
  // from mailing the owner twice (the unique index folds the repeat into the
  // row already on file; `created: false` is how we know it did). Keying on
  // it is safe ONLY because the whole send lives in `after()`: the lookup, the
  // render and the request to Resend all run once this action's response has
  // already left, so a first submission and a duplicate return the same value
  // at the same moment. Await it here and the extra round-trips on the
  // `created` branch would leak, through timing, whether that (address,
  // program) pair already had a request open — the oracle the receipt below
  // was designed to avoid.
  //
  // The recipient is resolved from `program_members`, never from the form: an
  // anonymous action cannot be allowed to choose who our mail reaches. A
  // program with no owner yet (unclaimed, mid-claim) has nobody to tell, and
  // the request still sits in the admin queue exactly as before.
  if (filed.created) {
    const programName = programDisplayName(program.schoolName, program.team);
    const requesterName = input.name?.trim() || null;
    const programId = program.id;
    const programKey = input.programKey;

    after(async () => {
      const owner = await getProgramOwner(programId);
      if (!owner) return;
      // "Team activity" on Settings › Preferences. Checked here, after the
      // response has left, so the switch's state leaks through no timing.
      if (!(await wantsNotification(owner.userId, "notifyTeamActivity")))
        return;

      const sent = await sendEmail(
        joinRequestOwnerNoticeEmail({
          to: owner.email,
          ownerName: owner.name,
          programName,
          // Normalised the way `fileRequest` stored it, so the address in the
          // mail is the one the owner will see on the roster row.
          requesterEmail: email.toLowerCase(),
          requesterName,
        }),
      );

      if (!sent.ok) {
        // Same shape as the receipt: the row is already written and the
        // roster page shows it regardless. `sendEmail` logged the cause.
        console.warn("[claim] join-request owner notice not sent", {
          programKey,
        });
      }
    });

    // The admin notice — only for a program with no owner yet. A join request
    // is the owner's decision; admins step in only when there is nobody to
    // make it. Not gated on the owner's `notifyTeamActivity`: an owner who
    // muted the mail still decides from the roster.
    if (filed.id) {
      const requestId = filed.id;
      after(async () => {
        if (await getProgramOwner(program.id)) return;
        const requestDb = createAdminClient();
        await notifyAdminsReviewNeeded(requestDb, {
          kind: "request",
          id: requestId,
          programName,
          requesterName: requesterName ?? email,
          requesterEmail: email.toLowerCase(),
          reason: "New invite request — nobody has acted on it yet",
        });
      });
    }
  }

  // The receipt — deliberately NOT a mail relay, and deliberately NOT a timing
  // oracle. This action is anonymous and unauthenticated: mailing whatever
  // address the form carried would let anyone send our mail to any inbox, and
  // awaiting a send gated on "did this call create a new request row" would
  // leak, through timing, whether that (address, program) pair already had
  // one open.
  //
  // So the send turns on TWO facts, and BOTH are about the CALLER alone:
  //
  //   1. there is a signed-in session — `getUser()` verifies it against the
  //      auth server, so nothing posted from the form can fake it; and
  //   2. the address typed into the form is that session's OWN account email,
  //      compared case-insensitively.
  //
  // A signed-out requester, or a signed-in one who typed someone else's
  // address, gets the on-screen confirmation and no mail. The receipt can
  // therefore only ever reach an address its caller has already proven they
  // control — never an arbitrary, unverified inbox. And because the decision
  // reads only the session and the typed address — never a `program_requests`
  // lookup — a first submission and a duplicate submission are identical in
  // both timing and result: nothing here reveals whether a row already existed.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const accountEmail = user?.email?.trim();
  if (accountEmail && accountEmail.toLowerCase() === email.toLowerCase()) {
    const sent = await sendEmail(
      inviteRequestReceivedEmail({
        // The verified account address itself — provably the caller's own,
        // never anything the form could have steered.
        to: accountEmail,
        programName: programDisplayName(program.schoolName, program.team),
        // Optional on the form, so the greeting has to survive without it.
        requesterName: input.name?.trim() || null,
      }),
    );

    if (!sent.ok) {
      // The row is what matters and it is already written — staff can act on
      // the request whether or not the receipt arrived. `sendEmail` logged the
      // technical cause; this names the request that went unacknowledged.
      console.warn("[claim] invite-request receipt not sent", {
        programKey: input.programKey,
      });
    }
  }

  return { ok: true };
}

/**
 * F3.3 "They no longer work here" and F3.4 "This isn't right".
 *
 * Two different things behind one control, and the difference is the program's
 * state. A program mid-claim gets an objection to that claim — which is where
 * `nextClaimStatus` finally has a production caller. A program already active
 * gets an ownership dispute, because there is no claim left to object to and
 * reversing ownership is not something a stranger's click should do.
 */
export async function raiseObjection(input: {
  programKey: string;
  email: string;
  note?: string;
}): Promise<ActionOutcome> {
  const long = tooLong(input);
  if (long) return { ok: false, error: long };

  const email = input.email.trim();
  if (!email)
    return { ok: false, error: "Add an email address so we can follow up." };

  const db = createAdminClient();
  const { data: program } = await db
    .from("programs")
    .select("id, status, school_name, team")
    .eq("program_key", input.programKey)
    .maybeSingle();

  if (!program) return { ok: false, error: "We could not find that program." };

  if (program.status === "claim_pending") {
    const { data: claim } = await db
      .from("program_claims")
      .select("id, status, claimed_email, claimant_name, domain_matched")
      .eq("program_id", program.id)
      .in("status", ["pending_email", "pending_review", "objection_window"])
      .maybeSingle();

    if (claim) {
      const next = nextClaimStatus(claim.status as ClaimStatus, {
        type: "object",
      });
      if (next) {
        await db
          .from("program_claims")
          .update({ status: next, review_notes: input.note?.trim() || null })
          .eq("id", claim.id);

        // An objection does NOT reverse anything on its own — the objector
        // could themselves be the stale record. The program returns to
        // unclaimed so it is claimable again, and the dispute is filed for a
        // human either way.
        await db
          .from("programs")
          .update({
            status: "unclaimed",
            owner_user_id: null,
            claimed_at: null,
          })
          .eq("id", program.id);

        // After the durable write, never before: the claim already reads
        // `objected` and the program is already back to unclaimed by the time
        // this fires. Only wired on THIS transition — `next === "objected"` —
        // because that is the one outcome of an objection that actually needs
        // a human: every other `next` this switch can produce here is null
        // (an illegal move on an already-terminal claim), which files the
        // dispute below and nothing else. `after()` so the objector's own
        // response — same screen either way — is not held up waiting on mail
        // to every admin, matching how the other three call sites defer this.
        if (next === "objected") {
          const claimId = claim.id;
          const claimantName = claim.claimant_name;
          const claimedEmail = claim.claimed_email;
          const domainMatched = claim.domain_matched;
          const programName = programDisplayName(
            program.school_name,
            program.team,
          );
          after(async () => {
            await notifyAdminsReviewNeeded(db, {
              kind: "claim",
              id: claimId,
              programName,
              claimantName,
              claimantEmail: claimedEmail,
              // `announcedRecipients` is irrelevant here: `reviewReason`
              // returns "Someone objected to this claim" for any
              // `status: "objected"` before it ever looks at that argument or
              // `domainMatched`, so there is no real count to pass — same
              // precedent as `admin-requests-server.ts`'s `toClaimRow`, which
              // threads a placeholder through the same helper for the same
              // reason.
              reason: reviewReason({
                domainMatched,
                announcedRecipients: 0,
                status: "objected",
              }),
            });
          });
        }
      }
    }
  }

  const filed = await fileRequest({
    kind: "ownership_dispute",
    programId: program.id as string,
    email,
    note: input.note,
  });
  return toActionOutcome(filed);
}

/** F3.1 — the program is not in the directory. */
export async function submitUnlistedProgram(input: {
  school: string;
  team: string;
  email: string;
  /** Asked on the form since 2026-11-21; optional here for an older tab. */
  name?: string;
  /** One of `CLAIM_ROLES`, or absent. Anything else files as "no role". */
  role?: string;
}): Promise<ActionOutcome> {
  const long = tooLong(input);
  if (long) return { ok: false, error: long };

  const school = input.school.trim();
  const email = input.email.trim();
  const name = input.name?.trim();

  if (!school) return { ok: false, error: "Add the school name." };
  if (!email) return { ok: false, error: "Add an email address." };
  if (!toGenderedSquad(input.team)) {
    return { ok: false, error: "Choose a team." };
  }

  // This used to console.log and return success while the form told the user
  // "we have {school}, we'll email you". Now it is a row somebody can act on.
  const filed = await fileRequest({
    kind: "unlisted_program",
    email,
    name: input.name,
    role: toClaimRole(input.role),
    schoolName: school,
    team: input.team,
  });

  // Its own new open row, same as `requestInvite` above: there is no owner to
  // notify at all — the whole point of this form is that the program does not
  // exist in the directory yet — so an admin is the ONLY person who can act on
  // it, and this is the only notice this row ever gets.
  if (filed.ok && filed.created && filed.id) {
    const requestId = filed.id;
    const programName = programDisplayName(school, input.team);
    after(async () => {
      const db = createAdminClient();
      await notifyAdminsReviewNeeded(db, {
        kind: "request",
        id: requestId,
        programName,
        requesterName: name || email,
        requesterEmail: email.toLowerCase(),
        reason: "New unlisted-program submission — not yet in the directory",
      });
    });
  }

  // The receipt follows `requestInvite`'s rule exactly, for the same reason:
  // this form works signed out and takes any address, so mailing whatever was
  // typed would let anyone send our email — carrying a school name they chose
  // — to any inbox. It goes only to a signed-in caller's OWN account address.
  // A signed-out requester has the on-screen confirmation, and the answer
  // (claim invite or decline) still reaches the address they gave, because a
  // person decides that one. Sent whether or not the row was new: the same
  // two facts decide it either way, so it reveals nothing about the queue.
  //
  // The session is read here, during the request, where its cookies are; only
  // the Resend round trip is deferred with `after()`, so the confirmation
  // screen never waits on mail.
  if (filed.ok) {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const accountEmail = user?.email?.trim();
    if (accountEmail && accountEmail.toLowerCase() === email.toLowerCase()) {
      const receipt = unlistedProgramReceivedEmail({
        to: accountEmail,
        programName: programDisplayName(school, input.team),
        requesterName: name || null,
      });
      after(async () => {
        const sent = await sendEmail(receipt);
        if (!sent.ok) {
          console.warn("[claim] unlisted-program receipt not sent", {
            school,
          });
        }
      });
    }
  }

  return toActionOutcome(filed);
}
