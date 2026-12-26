/**
 * Transactional email.
 *
 * Import from here, not from the files underneath — the split between the
 * sender, the shell and a template is an implementation detail, and a caller
 * reaching past it is how a second sender eventually appears.
 *
 * Adding an email is three steps: write a template under `templates/` that
 * returns an `EmailMessage`, export it here, and call `sendEmail()` with it
 * from a server action or route handler. The shell is not optional — an email
 * that does not render through it will not look like the six auth templates,
 * and product mail that looks unlike auth mail reads as a phishing attempt.
 *
 * ── What exists, and what fires it ──────────────────────────────────────────
 *
 * | Email                    | Trigger                                        |
 * |--------------------------|------------------------------------------------|
 * | Program invite           | `inviteMember()` — WIRED                        |
 * | Vendor deletion request  | `/api/cron/vendor-deletion-requests` (daily) — matches users deleted, to `SPLITSTEP_DELETION_EMAIL` (cc alerts inbox), or to `INTERNAL_ALERTS_ADDRESS` until it is set — WIRED |
 * | Analysis ready           | `deriveAndPublish()` sets `completed` · pref `notifyAnalysisReady`, `claimSend("analysis_ready:<job_id>")`; says "Verification pending" only when `verificationPendingFor()` holds — WIRED |
 * | Analysis verified        | a label session's FIRST publish (`writeLabelSessionComplete()`) verifies a match that was NOT verified before it and on which no other session ever published, to the uploader of the match's job that had `analysis_ready:<job_id>` sent (none sent → no mail) · pref `notifyAnalysisReady`, `claimSend("analysis_verified:<job_id>")` — WIRED |
 * | Analysis failed          | final `failed` (webhook, poll) / `derivation_failed` · pref `notifyAnalysisFailed` — WIRED |
 * | Analysis failed (internal) | `notifyAnalysisOutcome({ outcome: "failed" })`, same final failures as above, to `INTERNAL_ALERTS_ADDRESS` only — no pref, `claimSend("analysis_failed_internal:<job_id>")` — WIRED |
 * | Webhook unreadable (internal) | the SplitStep webhook route, a SIGNED delivery whose body is not JSON or names no job id or status (`unreadableWebhookReason()`), to `INTERNAL_ALERTS_ADDRESS` only, `claimSend("webhook_unreadable:<reason>:<utc day>")` — WIRED |
 * | Upload paused           | `/api/cron/reap-stalled-uploads` (every 5 min, `pg_cron` → `pg_net`) — a job still `uploading` with no progress write for 20 minutes, to its `created_by` · pref `notifyAnalysisFailed`, `claimSend("upload_paused:<job_id>")` — WIRED once the schedule migration is applied |
 * | Playlist shared         | `/api/cron/shared-playlist-mail` (every 5 min, `pg_cron` → `pg_net`) — a coach turned a playlist's eye on 10 minutes to a day ago, to the player in the match who has not opened it, picked by `shared_playlist_mail_due()` · pref `emailSharedPlaylists`, `claimSend("playlist_shared:<match_id>:<user_id>")` — WIRED once the schedule migration is applied |
 * | Usage alert (80% / spent) | `reserveQuota()` crosses a line, to owner + coaches · pref `notifyUsageAlerts`, `claimSend("usage_<severity>:<program_id>:<billing month \| season start>")` — the season wording for a program on a season plan — WIRED |
 * | Plan usage alert (80% / spent) | the same crossing on a player's Player / Player Pro hours (`notifyUsageThreshold()`), to the player · pref `notifyUsageAlerts`, `claimSend("usage_<severity>:<user_id>:<hours window start>")`, one per threshold per hours window — WIRED |
 * | Weekly team digest       | Monday schedule · pref `weeklyTeamDigest` — NOT WIRED, row hidden |
 * | Claim verify address     | signed-in `startClaim()` / `resendClaim()` — WIRED |
 * | Claim verify identity    | `sendClaimVerification()` — an admin, by hand, from the review queue — WIRED |
 * | Claim approved           | `approveClaim()`, to the claimant — WIRED       |
 * | Claim declined           | `rejectClaim()` / `handBackClaim()`, to the claimant — WIRED |
 * | Claim objection notice   | nothing — the announced claim was cut           |
 * | Program claim invite     | `createProgram()` — an admin seeded a college row for a coach with no account — WIRED |
 * | Invite request received  | `requestInvite()`, to a signed-in requester's own address — WIRED |
 * | Join request owner notice | `requestInvite()` on a NEW open row, to the program owner · pref `notifyTeamActivity` — WIRED |
 * | Member joined            | every accept path in `join-actions.ts`, to the program owner · pref `notifyTeamActivity` — WIRED |
 * | Invite request declined  | `resolveRequest(id, "dismissed")`, to the requester — WIRED |
 * | Unlisted program received | `submitUnlistedProgram()`, only when a session is signed in and the typed address is its own account email (same rule as the invite-request receipt) — a signed-out requester sees the screen and gets no mail — WIRED |
 * | Unlisted program declined | `resolveRequest(id, "dismissed")` on an `unlisted_program` row, to the address on the request — WIRED. "Close without adding" (`resolved`) sends nothing; a team created from the request sends the program claim invite instead |
 * | Expired-invite nudge     | `requestFreshInvite()` — WIRED                  |
 * | Ownership transferred    | `transferProgramOwnership()`, to the new owner — WIRED |
 * | Member left              | `leaveProgram()`, to the owner · pref `notifyTeamActivity` — WIRED |
 * | First-upload nudge (×2)  | `/api/cron/first-upload-nudges` (daily, 17:00 UTC) — a sign-up 2–7 days old (step 1, SwingVision import) or 7–14 days (step 2, video), in no program, with no match or job, picked by `first_upload_nudge_candidates()` · pref `emailGettingStarted`, one-click unsubscribe + postal address, `claimSend("first_upload_nudge:<step>:<user_id>")` — WIRED once the migration is applied |
 * | Admin review needed      | `notifyAdminsReviewNeeded()` — a claim lands in `pending_review`/`objected`, or a new open `program_requests` row (a join request only when the program has no owner to decide it) — to every `is_admin` user plus `INTERNAL_ALERTS_ADDRESS` — WIRED |
 * | Program went live (internal) | `notifyProgramWentLive()` — a claim lands live via `completeClaim()` / `completeClaimWithToken()` (path `auto`) or an admin's `approveClaim()` opens its objection window (path `reviewed`) — to `INTERNAL_ALERTS_ADDRESS` only, once per program via `claimSend("program_live:<program_id>")` — WIRED |
 * | New signup (internal)    | `public.users` insert → `pg_net` → `/api/webhooks/internal-events` → `notifyInternalEvent()`, to `INTERNAL_ALERTS_ADDRESS` only, `claimSend("signup_internal:<user_id>")` — WIRED once Vault holds `cron_secret` |
 * | Upload (internal)        | same route: a first-attempt `processing_jobs` row leaving `pending`/`uploading` (video), or a `match_files` insert (SwingVision), to `INTERNAL_ALERTS_ADDRESS` only, `claimSend("upload_internal:<job_id \| match_id>")` — WIRED once Vault holds `cron_secret` |
 * | Feedback (internal)      | same route: a `product_feedback` insert (the first-match prompt's answer, `submit_product_feedback()`), with the note in full, to `INTERNAL_ALERTS_ADDRESS` only, `claimSend("feedback_internal:<feedback_id>")` — WIRED once Vault holds `cron_secret` |
 * | Player message (internal) | same route: a `support_messages` insert with `author_role = 'player'` (the in-app "Message Advantage" thread, `send_support_message()`, or a feedback note opening one), with the message in full and a link to `/admin/messages?id=<thread_id>`, to `INTERNAL_ALERTS_ADDRESS` only, `claimSend("support_message_internal:<message_id>")` — WIRED once the `support_messages` trigger is applied |
 * | Player reply (staff)     | `sendStaffMessage()` (`src/app/admin/messages/actions.ts`) — a staff reply in the in-app support thread with "email a copy" on (the default), to the player only, never a receipt for their own message, `claimSend("support_reply:<message_id>")`, `email_copy_sent_at` stamped only after a successful send — WIRED |
 * | Plans 2027 notice (×2) | `scripts/send-plans-2027-notice.ts`, run by hand by Cj only (dry run unless `--send --confirm <count>`) — every account, and the pilot teams' owners + coaches in their own wording (blocked until `PILOT_NOTICE_APPROVED`), `notification_sends` keys `plans_2027_notice:<user_id>` / `plans_2027_pilot_notice:<program_id>:<user_id>` — ONE-OFF, NOT EVENT-WIRED |
 * | Affiliate statement    | `/api/cron/affiliate-statements` (`vercel.json`, the 1st, 08:00 UTC, again the 2nd and 3rd for a failed send) — `runAffiliateStatements()`: every active coach or creator affiliate with a commission created, approved or paid last month, signed by Cj, `claimSend("affiliate_statement:<affiliate_id>:<YYYY-MM>")` — WIRED |
 * | Label To do            | a match entering the labellers' To do (automatic or an admin's Add), one per labeller, signed by Cj, to every `is_labeller` user but test accounts, `claimSend("label_todo:<job_id>:<user_id>")` — `notifyLabellersOfTodo()`, called by `autoAddToLabelTodo()` and `addToLabelTodo()` — WIRED |
 *
 * The claim and invite-request rows fire from
 * `services/programs/{admin-actions,claim-actions}.ts`. None of them can fail
 * its action: the row is written first and a failed send is logged, never
 * returned — same shape as `inviteMember`.
 *
 * Five qualifications on that table, each a decision rather than an omission:
 *
 *  - **"Claim verify identity" is the one claim email a person sends by hand,
 *    and the one that is meant to be sent twice.** Every other row here fires
 *    from an event; this one fires because an admin looked at a claim they
 *    could not decide and asked the claimed address to vouch for itself. It
 *    therefore takes NO `claimSend()` key: that guard exists for triggers that
 *    can fire twice for one event, where the second send is an accident, and
 *    here the second send is an admin pressing Resend because the first did
 *    not arrive. A dedupe key would eat the retry and report success.
 *
 *  - **The objection notice has no caller and is not waiting for one.** The
 *    announced claim — mail to every scraped contact on a program whenever
 *    somebody claimed it — was cut before launch. It is unsolicited mail to
 *    people who never signed up, it reads like phishing, and it burns the
 *    sending domain the invitations depend on. The template stays because the
 *    decision could be revisited with real consent; the header on the admin
 *    requests page (`src/app/admin/requests/page.tsx`, formerly the
 *    claims-review page) is where it was made.
 *  - **"Claim approved" fires on the reviewed path only.** A claim that matches
 *    a recorded staff contact skips review entirely and lands live inside
 *    `complete_program_claim`, with the claimant already looking at their
 *    program — no waiting screen was opened, so there is no silence to close.
 *  - **"Invite request received" is a receipt to the requester; "Join request
 *    owner notice" is the notice to the owner.** They are gated differently
 *    because they carry different risks. The receipt sends ONLY when the
 *    requester is signed in and typed their OWN account address — never to an
 *    arbitrary, unverified inbox — so the anonymous form cannot be turned into
 *    a mail relay. The owner notice goes to an address resolved server-side
 *    from `program_members` (`services/programs/program-owner.ts`), never one
 *    the form carried, and fires only when a NEW open row was created — a
 *    resubmitted form collapses into the existing row and mails nobody twice.
 *    It runs in `after()` so the caller's response is identical whether or not
 *    it fired: the form still cannot be used as a pending-request timing
 *    oracle. There is no "invite request approved": approving one sends a
 *    real invitation, and two messages about one decision is one too many.
 *  - **"Member joined" closes the far end of the invitation.** It fires from the
 *    one funnel every accept passes through, after the membership row is
 *    confirmed and before the redirect, to the owner resolved by the same
 *    `program-owner.ts` helper — skipped when the joiner IS the owner, and a
 *    failed send only logs: the membership stands either way.
 *
 * A `pref` column names the switch on Settings › Preferences that gates the
 * send. Gating and once-only delivery live in `services/notifications/` —
 * `getNotificationPrefs()` / `wantsNotification()` read the switch for a user
 * who may not be the caller, and `claimSend()` keys one-shot mail in
 * `notification_sends` so a retried webhook or a re-run derivation stays
 * silent. The digest is the one row still unwired (`docs/email-system.md` §9).
 */

export { sendEmail, type EmailMessage, type EmailResult } from "./send";
export {
  renderEmail,
  renderText,
  preferenceNote,
  type EmailContent,
  type EmailFact,
  type EmailRow,
  type EmailSpan,
  type EmailParagraph,
} from "./shell";
export {
  FROM_ADDRESS,
  SUPPORT_ADDRESS,
  INTERNAL_ALERTS_ADDRESS,
} from "./config";

export {
  programInviteEmail,
  type ProgramInviteInput,
  type InviteRole,
} from "./templates/program-invite";

export {
  analysisReadyEmail,
  analysisVerifiedEmail,
  analysisFailedEmail,
  analysisFailedInternalEmail,
  webhookUnreadableInternalEmail,
  uploadPausedEmail,
  type AnalysisReadyInput,
  type AnalysisVerifiedInput,
  type AnalysisFailedInput,
  type AnalysisFailedInternalInput,
  type WebhookUnreadableInternalInput,
} from "./templates/analysis";

export {
  playlistSharedEmail,
  type PlaylistSharedInput,
} from "./templates/playlists";
export { labelTodoEmail, type LabelTodoInput } from "./templates/label-todo";
export {
  affiliateStatementEmail,
  type AffiliateStatementInput,
  type AffiliateStatementPayment,
} from "./templates/affiliate-statement";

export {
  teamDigestEmail,
  digestIsWorthSending,
  type TeamDigestInput,
  type DigestMatch,
} from "./templates/team-digest";

export {
  claimVerifyAddressEmail,
  claimVerifyIdentityEmail,
  claimApprovedEmail,
  claimDeclinedEmail,
  claimObjectionNoticeEmail,
  programClaimInviteEmail,
  type ClaimVerifyAddressInput,
  type ClaimVerifyIdentityInput,
  type ClaimApprovedInput,
  type ClaimDeclinedInput,
  type ClaimObjectionNoticeInput,
  type ProgramClaimInviteInput,
} from "./templates/claim";

export {
  unlistedProgramReceivedEmail,
  unlistedProgramDeclinedEmail,
  type UnlistedProgramReceivedInput,
  type UnlistedProgramDeclinedInput,
} from "./templates/unlisted-program";

export {
  ownershipTransferredEmail,
  type OwnershipTransferredInput,
} from "./templates/ownership-transferred";

export {
  memberLeftOwnerEmail,
  type MemberLeftOwnerInput,
} from "./templates/member-left";

export {
  plans2027NoticeEmail,
  plans2027PilotNoticeEmail,
  PILOT_NOTICE_APPROVED,
  type Plans2027NoticeInput,
  type Plans2027PilotNoticeInput,
} from "./templates/plans-2027-notice";

export {
  planUsageAlertEmail,
  usageAlertEmail,
  type PlanUsageAlertInput,
  type UsageAlertInput,
  type UsageAlertSeverity,
} from "./templates/usage-alert";

export {
  inviteRequestReceivedEmail,
  joinRequestOwnerNoticeEmail,
  memberJoinedOwnerEmail,
  inviteRequestDeclinedEmail,
  expiredInviteNudgeEmail,
  type InviteRequestReceivedInput,
  type JoinRequestOwnerNoticeInput,
  type MemberJoinedOwnerInput,
  type JoinedRole,
  type InviteRequestDeclinedInput,
  type ExpiredInviteNudgeInput,
} from "./templates/invite-request";

export {
  adminReviewNeededEmail,
  programLiveInternalEmail,
  type AdminReviewNeededInput,
  type ProgramLiveInternalInput,
} from "./templates/admin";

export {
  feedbackInternalEmail,
  signupInternalEmail,
  supportMessageInternalEmail,
  uploadInternalEmail,
  type FeedbackInternalInput,
  type SignupInternalInput,
  type SupportMessageInternalInput,
  type SupportMessageTopic,
  type UploadInternalInput,
  type UploadKind,
} from "./templates/internal-activity";

export {
  firstUploadNudgeEmail,
  type FirstUploadNudgeInput,
  type FirstUploadStep,
} from "./templates/first-upload";

export {
  supportReplyEmail,
  type SupportReplyInput,
} from "./templates/support-reply";
export {
  vendorDeletionEmail,
  vendorDeletionUnrecordedEmail,
  type VendorDeletionEmailInput,
  type VendorDeletionUnrecordedEmailInput,
} from "./templates/vendor-deletion";
