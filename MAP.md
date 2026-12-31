# MAP.md — where things are

`AGENTS.md` answers *how to work here*. This answers *where things are*.
419 TypeScript files is more than a fresh context can orient in from
conventions alone.

**The route table below is generated.** Run `npm run map` after adding or
removing a route; `npm test` fails if it is stale. Everything outside the
markers is hand-written — edit it as things move.

## Routes

<!-- ROUTES:START -->

| Route | Page file |
|---|---|
| `/check-email` | [`src/app/(auth)/check-email/page.tsx`](src/app/(auth)/check-email/page.tsx) |
| `/confirm` | [`src/app/(auth)/confirm/page.tsx`](src/app/(auth)/confirm/page.tsx) |
| `/email/unsubscribe` | [`src/app/(auth)/email/unsubscribe/page.tsx`](src/app/(auth)/email/unsubscribe/page.tsx) |
| `/error` | [`src/app/(auth)/error/page.tsx`](src/app/(auth)/error/page.tsx) |
| `/forgot-password` | [`src/app/(auth)/forgot-password/page.tsx`](src/app/(auth)/forgot-password/page.tsx) |
| `/login` | [`src/app/(auth)/login/page.tsx`](src/app/(auth)/login/page.tsx) |
| `/oauth/consent` | [`src/app/(auth)/oauth/consent/page.tsx`](src/app/(auth)/oauth/consent/page.tsx) |
| `/sign-up-success` | [`src/app/(auth)/sign-up-success/page.tsx`](src/app/(auth)/sign-up-success/page.tsx) |
| `/sign-up` | [`src/app/(auth)/sign-up/page.tsx`](src/app/(auth)/sign-up/page.tsx) |
| `/update-password` | [`src/app/(auth)/update-password/page.tsx`](src/app/(auth)/update-password/page.tsx) |
| `/admin` | [`src/app/admin/(today)/page.tsx`](src/app/admin/(today)/page.tsx) |
| `/admin/affiliates` | [`src/app/admin/affiliates/(list)/page.tsx`](src/app/admin/affiliates/(list)/page.tsx) |
| `/admin/affiliates/[affiliateId]` | [`src/app/admin/affiliates/[affiliateId]/page.tsx`](src/app/admin/affiliates/[affiliateId]/page.tsx) |
| `/admin/affiliates/payout` | [`src/app/admin/affiliates/payout/page.tsx`](src/app/admin/affiliates/payout/page.tsx) |
| `/admin/ask` | [`src/app/admin/ask/page.tsx`](src/app/admin/ask/page.tsx) |
| `/admin/conferences` | [`src/app/admin/conferences/(list)/page.tsx`](src/app/admin/conferences/(list)/page.tsx) |
| `/admin/conferences/[conferenceId]` | [`src/app/admin/conferences/[conferenceId]/page.tsx`](src/app/admin/conferences/[conferenceId]/page.tsx) |
| `/admin/labels` | [`src/app/admin/labels/(board)/page.tsx`](src/app/admin/labels/(board)/page.tsx) |
| `/admin/labels/[sessionId]` | [`src/app/admin/labels/[sessionId]/page.tsx`](src/app/admin/labels/[sessionId]/page.tsx) |
| `/admin/labels/[sessionId]/practice` | [`src/app/admin/labels/[sessionId]/practice/page.tsx`](src/app/admin/labels/[sessionId]/practice/page.tsx) |
| `/admin/labels/pay` | [`src/app/admin/labels/pay/page.tsx`](src/app/admin/labels/pay/page.tsx) |
| `/admin/matches` | [`src/app/admin/matches/(list)/page.tsx`](src/app/admin/matches/(list)/page.tsx) |
| `/admin/matches/[matchId]` | [`src/app/admin/matches/[matchId]/page.tsx`](src/app/admin/matches/[matchId]/page.tsx) |
| `/admin/messages` | [`src/app/admin/messages/page.tsx`](src/app/admin/messages/page.tsx) |
| `/admin/outreach` | [`src/app/admin/outreach/page.tsx`](src/app/admin/outreach/page.tsx) |
| `/admin/pilots` | [`src/app/admin/pilots/page.tsx`](src/app/admin/pilots/page.tsx) |
| `/admin/requests` | [`src/app/admin/requests/page.tsx`](src/app/admin/requests/page.tsx) |
| `/admin/teams` | [`src/app/admin/teams/(list)/page.tsx`](src/app/admin/teams/(list)/page.tsx) |
| `/admin/teams/[programId]` | [`src/app/admin/teams/(team)/[programId]/page.tsx`](src/app/admin/teams/(team)/[programId]/page.tsx) |
| `/admin/uploads` | [`src/app/admin/uploads/(redirect)/page.tsx`](src/app/admin/uploads/(redirect)/page.tsx) |
| `/admin/uploads/[matchId]/resume` | [`src/app/admin/uploads/[matchId]/resume/page.tsx`](src/app/admin/uploads/[matchId]/resume/page.tsx) |
| `/admin/uploads/new` | [`src/app/admin/uploads/new/page.tsx`](src/app/admin/uploads/new/page.tsx) |
| `/claim/[programKey]/object` | [`src/app/claim/[programKey]/object/page.tsx`](src/app/claim/[programKey]/object/page.tsx) |
| `/claim/[programKey]` | [`src/app/claim/[programKey]/page.tsx`](src/app/claim/[programKey]/page.tsx) |
| `/claim/[programKey]/request` | [`src/app/claim/[programKey]/request/page.tsx`](src/app/claim/[programKey]/request/page.tsx) |
| `/claim/[programKey]/setup` | [`src/app/claim/[programKey]/setup/page.tsx`](src/app/claim/[programKey]/setup/page.tsx) |
| `/claim/[programKey]/terms` | [`src/app/claim/[programKey]/terms/page.tsx`](src/app/claim/[programKey]/terms/page.tsx) |
| `/claim/check-email` | [`src/app/claim/check-email/page.tsx`](src/app/claim/check-email/page.tsx) |
| `/claim` | [`src/app/claim/page.tsx`](src/app/claim/page.tsx) |
| `/claim/program/new` | [`src/app/claim/program/new/page.tsx`](src/app/claim/program/new/page.tsx) |
| `/claim/program` | [`src/app/claim/program/page.tsx`](src/app/claim/program/page.tsx) |
| `/claim/program/referral` | [`src/app/claim/program/referral/page.tsx`](src/app/claim/program/referral/page.tsx) |
| `/claim/ready` | [`src/app/claim/ready/page.tsx`](src/app/claim/ready/page.tsx) |
| `/claim/review` | [`src/app/claim/review/page.tsx`](src/app/claim/review/page.tsx) |
| `/claim/team/about` | [`src/app/claim/team/about/page.tsx`](src/app/claim/team/about/page.tsx) |
| `/claim/team` | [`src/app/claim/team/page.tsx`](src/app/claim/team/page.tsx) |
| `/claim/team/requested` | [`src/app/claim/team/requested/page.tsx`](src/app/claim/team/requested/page.tsx) |
| `/claim/team/setup` | [`src/app/claim/team/setup/page.tsx`](src/app/claim/team/setup/page.tsx) |
| `/claim/team/terms` | [`src/app/claim/team/terms/page.tsx`](src/app/claim/team/terms/page.tsx) |
| `/claim/team/type` | [`src/app/claim/team/type/page.tsx`](src/app/claim/team/type/page.tsx) |
| `/claim/verify-identity` | [`src/app/claim/verify-identity/page.tsx`](src/app/claim/verify-identity/page.tsx) |
| `/claim/verify/failed` | [`src/app/claim/verify/failed/page.tsx`](src/app/claim/verify/failed/page.tsx) |
| `/dashboard` | [`src/app/dashboard/(home)/page.tsx`](src/app/dashboard/(home)/page.tsx) |
| `/dashboard/ask` | [`src/app/dashboard/ask/page.tsx`](src/app/dashboard/ask/page.tsx) |
| `/dashboard/help` | [`src/app/dashboard/help/page.tsx`](src/app/dashboard/help/page.tsx) |
| `/dashboard/matches/[matchId]` | [`src/app/dashboard/matches/(detail)/[matchId]/page.tsx`](src/app/dashboard/matches/(detail)/[matchId]/page.tsx) |
| `/dashboard/matches` | [`src/app/dashboard/matches/(list)/page.tsx`](src/app/dashboard/matches/(list)/page.tsx) |
| `/dashboard/matches/new` | [`src/app/dashboard/matches/new/page.tsx`](src/app/dashboard/matches/new/page.tsx) |
| `/dashboard/matches/sample` | [`src/app/dashboard/matches/sample/page.tsx`](src/app/dashboard/matches/sample/page.tsx) |
| `/dashboard/messages` | [`src/app/dashboard/messages/page.tsx`](src/app/dashboard/messages/page.tsx) |
| `/dashboard/opponents/[playerId]` | [`src/app/dashboard/opponents/[playerId]/page.tsx`](src/app/dashboard/opponents/[playerId]/page.tsx) |
| `/dashboard/opponents` | [`src/app/dashboard/opponents/page.tsx`](src/app/dashboard/opponents/page.tsx) |
| `/dashboard/settings/account` | [`src/app/dashboard/settings/account/page.tsx`](src/app/dashboard/settings/account/page.tsx) |
| `/dashboard/settings/affiliate` | [`src/app/dashboard/settings/affiliate/page.tsx`](src/app/dashboard/settings/affiliate/page.tsx) |
| `/dashboard/settings/connections` | [`src/app/dashboard/settings/connections/page.tsx`](src/app/dashboard/settings/connections/page.tsx) |
| `/dashboard/settings` | [`src/app/dashboard/settings/page.tsx`](src/app/dashboard/settings/page.tsx) |
| `/dashboard/settings/plan` | [`src/app/dashboard/settings/plan/page.tsx`](src/app/dashboard/settings/plan/page.tsx) |
| `/dashboard/settings/preferences` | [`src/app/dashboard/settings/preferences/page.tsx`](src/app/dashboard/settings/preferences/page.tsx) |
| `/dashboard/settings/profile` | [`src/app/dashboard/settings/profile/page.tsx`](src/app/dashboard/settings/profile/page.tsx) |
| `/dashboard/settings/subscription` | [`src/app/dashboard/settings/subscription/page.tsx`](src/app/dashboard/settings/subscription/page.tsx) |
| `/dashboard/settings/team` | [`src/app/dashboard/settings/team/page.tsx`](src/app/dashboard/settings/team/page.tsx) |
| `/dashboard/settings/teams` | [`src/app/dashboard/settings/teams/(list)/page.tsx`](src/app/dashboard/settings/teams/(list)/page.tsx) |
| `/dashboard/settings/teams/[programId]` | [`src/app/dashboard/settings/teams/[programId]/page.tsx`](src/app/dashboard/settings/teams/[programId]/page.tsx) |
| `/dashboard/settings/usage` | [`src/app/dashboard/settings/usage/page.tsx`](src/app/dashboard/settings/usage/page.tsx) |
| `/dashboard/statistics` | [`src/app/dashboard/statistics/page.tsx`](src/app/dashboard/statistics/page.tsx) |
| `/dashboard/team` | [`src/app/dashboard/team/(home)/page.tsx`](src/app/dashboard/team/(home)/page.tsx) |
| `/dashboard/team/ask` | [`src/app/dashboard/team/ask/page.tsx`](src/app/dashboard/team/ask/page.tsx) |
| `/dashboard/team/roster` | [`src/app/dashboard/team/roster/(list)/page.tsx`](src/app/dashboard/team/roster/(list)/page.tsx) |
| `/dashboard/team/roster/[playerId]` | [`src/app/dashboard/team/roster/[playerId]/page.tsx`](src/app/dashboard/team/roster/[playerId]/page.tsx) |
| `/dashboard/team/schedule` | [`src/app/dashboard/team/schedule/(list)/page.tsx`](src/app/dashboard/team/schedule/(list)/page.tsx) |
| `/dashboard/team/schedule/[eventId]` | [`src/app/dashboard/team/schedule/[eventId]/(event)/page.tsx`](src/app/dashboard/team/schedule/[eventId]/(event)/page.tsx) |
| `/dashboard/team/schedule/[eventId]/edit` | [`src/app/dashboard/team/schedule/[eventId]/edit/page.tsx`](src/app/dashboard/team/schedule/[eventId]/edit/page.tsx) |
| `/dashboard/team/schedule/[eventId]/score` | [`src/app/dashboard/team/schedule/[eventId]/score/page.tsx`](src/app/dashboard/team/schedule/[eventId]/score/page.tsx) |
| `/dashboard/team/schedule/new` | [`src/app/dashboard/team/schedule/new/(chooser)/page.tsx`](src/app/dashboard/team/schedule/new/(chooser)/page.tsx) |
| `/dashboard/team/schedule/new/dual` | [`src/app/dashboard/team/schedule/new/dual/page.tsx`](src/app/dashboard/team/schedule/new/dual/page.tsx) |
| `/dashboard/team/schedule/new/tournament` | [`src/app/dashboard/team/schedule/new/tournament/page.tsx`](src/app/dashboard/team/schedule/new/tournament/page.tsx) |
| `/dashboard/team/schedule/single/[matchId]` | [`src/app/dashboard/team/schedule/single/[matchId]/page.tsx`](src/app/dashboard/team/schedule/single/[matchId]/page.tsx) |
| `/dashboard/team/settings` | [`src/app/dashboard/team/settings/page.tsx`](src/app/dashboard/team/settings/page.tsx) |
| `/dashboard/team/statistics` | [`src/app/dashboard/team/statistics/page.tsx`](src/app/dashboard/team/statistics/page.tsx) |
| `/dashboard/team/upload` | [`src/app/dashboard/team/upload/page.tsx`](src/app/dashboard/team/upload/page.tsx) |
| `/design/admin-cleaning/check` | [`src/app/design/admin-cleaning/check/page.tsx`](src/app/design/admin-cleaning/check/page.tsx) |
| `/design/admin-cleaning/console` | [`src/app/design/admin-cleaning/console/page.tsx`](src/app/design/admin-cleaning/console/page.tsx) |
| `/design/admin-cleaning/court` | [`src/app/design/admin-cleaning/court/page.tsx`](src/app/design/admin-cleaning/court/page.tsx) |
| `/design/admin-cleaning/fewer-flags` | [`src/app/design/admin-cleaning/fewer-flags/page.tsx`](src/app/design/admin-cleaning/fewer-flags/page.tsx) |
| `/design/admin-cleaning/first-run` | [`src/app/design/admin-cleaning/first-run/page.tsx`](src/app/design/admin-cleaning/first-run/page.tsx) |
| `/design/admin-cleaning/missing-shot` | [`src/app/design/admin-cleaning/missing-shot/page.tsx`](src/app/design/admin-cleaning/missing-shot/page.tsx) |
| `/design/admin-cleaning` | [`src/app/design/admin-cleaning/page.tsx`](src/app/design/admin-cleaning/page.tsx) |
| `/design/admin-upload` | [`src/app/design/admin-upload/page.tsx`](src/app/design/admin-upload/page.tsx) |
| `/design/ask-limits` | [`src/app/design/ask-limits/page.tsx`](src/app/design/ask-limits/page.tsx) |
| `/design/ask/answers` | [`src/app/design/ask/answers/page.tsx`](src/app/design/ask/answers/page.tsx) |
| `/design/ask` | [`src/app/design/ask/page.tsx`](src/app/design/ask/page.tsx) |
| `/design/ask/plays` | [`src/app/design/ask/plays/page.tsx`](src/app/design/ask/plays/page.tsx) |
| `/design/ask/polish` | [`src/app/design/ask/polish/page.tsx`](src/app/design/ask/polish/page.tsx) |
| `/design/feedback` | [`src/app/design/feedback/page.tsx`](src/app/design/feedback/page.tsx) |
| `/design/file-step` | [`src/app/design/file-step/page.tsx`](src/app/design/file-step/page.tsx) |
| `/design/ipad` | [`src/app/design/ipad/page.tsx`](src/app/design/ipad/page.tsx) |
| `/design/labels-auto` | [`src/app/design/labels-auto/page.tsx`](src/app/design/labels-auto/page.tsx) |
| `/design/labels` | [`src/app/design/labels/page.tsx`](src/app/design/labels/page.tsx) |
| `/design/matches-list` | [`src/app/design/matches-list/page.tsx`](src/app/design/matches-list/page.tsx) |
| `/design/oauth-consent` | [`src/app/design/oauth-consent/page.tsx`](src/app/design/oauth-consent/page.tsx) |
| `/design/page-not-found` | [`src/app/design/page-not-found/page.tsx`](src/app/design/page-not-found/page.tsx) |
| `/design` | [`src/app/design/page.tsx`](src/app/design/page.tsx) |
| `/design/pilot-hours` | [`src/app/design/pilot-hours/page.tsx`](src/app/design/pilot-hours/page.tsx) |
| `/design/pilots` | [`src/app/design/pilots/page.tsx`](src/app/design/pilots/page.tsx) |
| `/design/plans-2027` | [`src/app/design/plans-2027/page.tsx`](src/app/design/plans-2027/page.tsx) |
| `/design/request-create-team/full` | [`src/app/design/request-create-team/full/page.tsx`](src/app/design/request-create-team/full/page.tsx) |
| `/design/request-create-team` | [`src/app/design/request-create-team/page.tsx`](src/app/design/request-create-team/page.tsx) |
| `/design/scouting-verify` | [`src/app/design/scouting-verify/page.tsx`](src/app/design/scouting-verify/page.tsx) |
| `/design/signed-in-auth` | [`src/app/design/signed-in-auth/page.tsx`](src/app/design/signed-in-auth/page.tsx) |
| `/design/upload-progress` | [`src/app/design/upload-progress/page.tsx`](src/app/design/upload-progress/page.tsx) |
| `/design/video-cut` | [`src/app/design/video-cut/page.tsx`](src/app/design/video-cut/page.tsx) |
| `/design/whats-new` | [`src/app/design/whats-new/page.tsx`](src/app/design/whats-new/page.tsx) |
| `/invitations/[inviteId]` | [`src/app/invitations/[inviteId]/page.tsx`](src/app/invitations/[inviteId]/page.tsx) |
| `/join/[token]` | [`src/app/join/[token]/page.tsx`](src/app/join/[token]/page.tsx) |
| `/label` | [`src/app/label/(board)/page.tsx`](src/app/label/(board)/page.tsx) |
| `/label/[sessionId]` | [`src/app/label/[sessionId]/page.tsx`](src/app/label/[sessionId]/page.tsx) |
| `/label/guide` | [`src/app/label/guide/page.tsx`](src/app/label/guide/page.tsx) |
| `/m/[token]` | [`src/app/m/[token]/page.tsx`](src/app/m/[token]/page.tsx) |
| `/onboarding` | [`src/app/onboarding/page.tsx`](src/app/onboarding/page.tsx) |
| `/` | [`src/app/page.tsx`](src/app/page.tsx) |
| `/terms-update` | [`src/app/terms-update/page.tsx`](src/app/terms-update/page.tsx) |
| `/wizard-reproduction` | [`src/app/wizard-reproduction/page.tsx`](src/app/wizard-reproduction/page.tsx) |

<!-- ROUTES:END -->

## Which component actually renders a page

A route file is rarely where the work is, and several components here share a
name across different routes. Picking by filename similarity edits a page
nobody was looking at.

**Use the `trace-route` skill before editing any dashboard UI.** It follows the
import chain and carries the full ambiguity table — including serve placement,
which exists four separate times.

## Source layout

| Directory | Holds |
|---|---|
| `src/app/(auth)/` | Auth route group — dual-panel layout, login/sign-up/password flows |
| `src/app/dashboard/` | Protected area: sidebar + header shell |
| `src/app/api/` | Route handlers, one directory per group: `upload`, `validate-file`, `matches/[matchId]`, `sample-match/video` (GET, a fresh read-only URL for the sample match's bundled clip — the blob name is a server constant and nothing in the request is read; anyone signed in — decision module `lib/services/sample-match/video.ts`), `matches/[matchId]/ball-paths` (GET, derived ball paths for anyone who can see the match — decision module `lib/services/splitstep/ball-paths-access.ts`), `home-insight`, `team-insight`, `player-insight` (POST `{ playerId }`, `{ opponentId }` or `{ self: true }`, exactly one — the season claim for a player on the active team workspace's roster, one of its opponents, or the viewer's own personal season (no id read, any workspace, spoken to them as "you"), all read as the viewer; `lib/data/player-insight.ts` writes the prompt and the evidence line), `ask` (POST, streamed answer about the viewer's own matches), `mcp` (POST, the Ask MCP server — Streamable HTTP, stateless, a Supabase OAuth access token as bearer; `.well-known/oauth-protected-resource` and `.well-known/oauth-authorization-server` under `src/app/` are its discovery documents — [`docs/ask-mcp-connector.md`](docs/ask-mcp-connector.md)), `programs/search` — plus money and webhook infra: `billing/checkout` (POST, Embedded Checkout for a Player / Player Pro plan or 1–50 extra hours), `billing/confirm` (POST, records a completed session now), `billing/portal` (POST, Stripe Customer Portal), `billing/upgrade/preview` + `billing/upgrade` (POST, Player → Player Pro with the decision-7 credit) — decision modules in `lib/services/billing/`, prices in `lib/billing/plans.ts`, price ids from env via `lib/stripe/prices.ts`; `create-checkout-session` (the retired $14 / $60 packs: refuses once plans are on sale) + `credits/confirm` + `webhooks/stripe` (signature check only; events handled in `lib/services/billing/webhook.ts`), `webhooks/playback` (POST, the Azure playback worker's signed reports — `lib/services/match-video/playback-copy.ts`, worker in `workers/playback/`; `webhooks/playback/deletes`, POST, hands the worker queued R2 playback copies to delete and dequeues each only once a HEAD confirms it gone — `lib/services/video-storage/delete-queue.ts`), `webhooks/splitstep` + `splitstep/jobs` (plus `jobs/[jobId]/resubmit` and `jobs/[jobId]/rederive`, POST, rebuilds a `DERIVATION_ERROR` job's statistics from stored results — no vendor call; and `jobs/[jobId]/cancel`, POST, removes a still-queued job at the vendor, then flips it to `cancelled` and releases its allowance) + `splitstep/upload-url` (Advantage Intelligence pipeline) |
| `src/components/ui/` | shadcn/ui primitives |
| `src/components/dashboard/` | Feature components, mirroring the dashboard routes |
| `src/lib/supabase/` | Four client factories: `server`, `client`, `admin` (service role), `bearer` (an access token in the header — `/api/mcp` only) |
| `src/lib/data/` | Server-side data layer, one file per domain (matches, activity, roster, team, schedule, opponents, ...). A `*-client.ts` twin exists only where a page recomputes in the browser; today none do |
| `src/lib/services/upload/` | Provider-strategy upload pipeline: parsers, providers, validators |
| `src/lib/services/email/` | Transactional email: one sender, one HTML shell, templates grouped by family. Auth mail is Supabase's own, in `supabase/email-templates/` — see [`docs/email-system.md`](docs/email-system.md) |
| `src/lib/llm/` | Provider-agnostic streaming adapter |
| `src/hooks/` | Shared React hooks |
| `supabase/functions/` | Edge functions |
| `scripts/` | Repo tooling, not shipped |
| `openapi/` | `advantage-api.yaml` — OpenAPI 3.1 description of the `src/app/api/` route handlers (auth, status codes, request/response schemas, examples); `npm run api:lint` checks it |

## Data layer

- **Four Supabase clients.** `server.ts` (cookie auth, Server Components and
  route handlers), `client.ts` (localStorage auth, browser), `admin.ts`
  (**service role — bypasses RLS entirely**), `bearer.ts` (a user's access
  token from the `Authorization` header, RLS as that user — `/api/mcp` only).
- **Schema:** verify against the live database via the Supabase MCP, not
  `supabase/migrations/` — the folder runs well behind.

## Docs

[`docs/README.md`](docs/README.md) indexes every doc and marks which are
current state versus point-in-time. Read it before trusting any doc here.
