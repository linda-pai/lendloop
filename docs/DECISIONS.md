# Decision log

Short records of design choices: what we chose, what else we considered, and
the cost we accepted. Newest at the bottom.

## 001. Convex local deployment for development

- **Choice:** Run the Convex backend locally (`npx convex dev`, no account needed).
- **Why:** Convex and n8n both run on the developer machine, so they reach each
  other without a tunnel. Reviewers can run the project without a Convex account.
- **Alternatives:** Convex cloud dev deployment plus a tunnel (cloudflared/ngrok)
  for n8n. Closer to production, but adds a moving part that can drop.
- **Cost:** No public URL, so third-party webhooks (for example Clerk) cannot
  reach the backend in development. See 002.

## 002. Users are stored by a client-called mutation, not a Clerk webhook

- **Choice:** After sign-in the client calls `users.store`, which upserts the
  user from the verified JWT (`ctx.auth`), keyed by `tokenIdentifier`.
- **Why:** The local backend cannot receive webhooks (001). A webhook would also
  add a second signing secret and trust boundary next to the n8n one, which is
  the integration this project is meant to show.
- **Cost:** A changed email reaches Convex only on the next sign-in, and a user
  deleted in Clerk is not deleted in Convex.
- **Production:** Add a verified Clerk webhook for `user.updated` and
  `user.deleted`. Deletion sync matters for data retention and erasure rights,
  especially for health data.

## 003. Roles live in Convex, not in Clerk metadata

- **Choice:** `users.role` in Convex is the only source of truth for authorization.
- **Why:** Role checks run in the same transaction as the data they protect, and
  a role change takes effect immediately instead of when a JWT expires.
- **Admin bootstrap:** `users:setRole` is an `internalMutation`, runnable only
  from the CLI with deployment credentials. No client path can grant a role.

## 004. Least-privilege authorization helpers

- **Choice:** `requireUser`, `requireAdmin`, `requireToolOwner`,
  `requireRequestParty`, `requireLoanParty` in `convex/lib/auth.ts`. Identity
  comes only from `ctx.auth`; no function accepts a userId or role from the client.
- **Admin does not bypass ownership.** Admins can remove any listing, view all
  loans and mark Trusted Lenders, but cannot edit other people's tools or act on
  their requests. Each admin power is a separate, explicit function.
- **Non-participants get NOT_FOUND, not FORBIDDEN,** on private records
  (requests, loans), so callers cannot learn which ids exist.

## 005. Calendar dates stored as "YYYY-MM-DD" strings

- **Why:** Lending is by whole days. Date strings avoid timezone drift (an
  evening in Taipei is still the same calendar day for a user elsewhere when the
  date is fixed at request time) and compare correctly as strings, which lets
  the overdue lookup be an index range on `dueDate`.

## 006. Requests and loans are separate tables

- **Why:** A request is an intent that can be declined or cancelled; a loan is
  the fact that a tool is lent out. Keeping them apart keeps each state machine
  small and gives admins a clean "all loans" view.

## 007. Tools are soft-deleted

- **Choice:** Deleting a listing sets `status: "deleted"`, `deletedAt`, `deletedBy`.
- **Why:** Loans and requests keep valid references, and an admin removal leaves
  an audit trail of who removed what and when.

## 008. Data minimization in the schema

- `users.email` is stored only because notifications need it and is never
  returned by public queries.
- Public queries return explicit projections (for the landing page: tool
  `name` and `category` only), not whole documents with fields hidden later.

## 009. Real (caught) email instead of a logged mock

- **Choice:** Store `users.email` and send notifications as email, delivered to
  a local Mailpit container. Nothing leaves the machine; no SMTP credentials exist.
- **Why:** The brief allows a logged mock, which would let us store no email at
  all. We chose email so reviewers can see each notification and reminder as a
  real message, which also makes failure and retry behavior easy to observe.
- **Cost:** One more piece of personal data. Mitigations: email is stored only
  on `users`, never returned by public queries, and sent to n8n only in the
  payload of the notification that needs it, together with tool name, dates and
  status, nothing else.
- **Not from the brief:** This is our assumption, as are 004 (admin cannot edit
  others' tools), 005 (date format) and 007 (soft delete).

## 010. Authentication by default through function wrappers

- **Choice:** Public functions are built from wrappers in
  `convex/lib/functions.ts` (`userQuery`, `userMutation`, `adminQuery`,
  `adminMutation`, `identityMutation`, `publicQuery`), made with
  `convex-helpers` custom functions. The wrappers verify the caller and put
  their record on `ctx.user`.
- **Enforced by lint:** ESLint forbids importing the raw `query`, `mutation`
  and `action` builders anywhere else. A new function is therefore
  authenticated unless its author deliberately picks `publicQuery`, which
  stands out in review.
- **Why not Next.js middleware:** The browser talks to Convex directly over a
  WebSocket, so `src/proxy.ts` only gates page navigation (UX). It cannot
  protect data.
- **Why the dependency:** Hand-written wrappers tend to lose the argument,
  `ctx` and return types that flow through to the client. `convex-helpers` is
  maintained by the Convex team (`get-convex`), is recommended by the Convex
  docs shipped with this version, and is pinned by `package-lock.json`.
- **What the wrappers cannot do:** Whether the caller may act on a specific
  tool, request or loan depends on the arguments. Those checks stay explicit
  in each function (`assertToolOwner`, `assertRequestParty`, `assertLoanParty`).

## 011. Signed n8n integration: claim before send, never guess

- **Signing:** Both directions use HS256 JWTs (HMAC-SHA256 with a shared
  secret), one secret per direction. The claims are the message, so the
  signature covers every field. n8n's Webhook node verifies incoming tokens
  before any workflow node runs; Convex verifies issuer, audience, age (five
  minutes), the `purpose` claim per route, and a single-use `jti`.
- **Outbox:** A request mutation writes its notification row in the same
  transaction as the status change, then schedules delivery.
- **Claim before send:** n8n claims an event from Convex before emailing. Only
  the first claim wins, so retries and replays cannot send twice.
- **Unknown outcome:** If Convex times out after n8n has claimed an event, the
  email may already be out. The event stays claimed instead of being
  re-queued; n8n reports "sent" when done, or the hourly cleanup marks it
  failed for an admin to retry. A duplicate email is worse than a late one.
- **Bounded retries:** Convex retries delivery five times with backoff, then
  marks the event failed. The admin page shows failures, the error workflow's
  reports, and a Retry button.
- **Accepted gap:** An admin retry after an unknown outcome can still send a
  second email. That is a deliberate human decision, made with the error in view.

## 012. Retries are visible and can be run on demand

- **Problem:** An event showing "Queued, 4 attempts" did not say whether the
  system was still retrying or stuck. The answer was only in the Convex
  dashboard.
- **Decision:** Each event records when delivery was last tried and when it
  runs next. The admin page shows both and refreshes them every 30 seconds.
  Queued notifications get "Retry now" next to the existing Retry for failed
  ones.
- **One retry chain per event:** The event stores its pending delivery job. A
  manual retry cancels that job before scheduling a new one, so attempts are
  not counted twice and backoff does not fork.
- **Why "Retry now" cannot double-send:** If an attempt is already in flight,
  both reach n8n, and the claim lets only the first one send. The security
  check script proves a replayed notification sends nothing.

## 013. Every account has an email

- **Problem:** `users.email` was optional, mirroring Clerk, where an account
  can exist without one. A user without an email could list and borrow but
  would never hear about requests or overdue loans, and delivery retried five
  times for nothing.
- **Decision:** Clerk requires email sign-up; `users.store` refuses an
  identity without an email with a clear message; the schema makes the field
  required. Collecting it is consistent with data minimization: it is needed
  for the core flow, and no query a user or admin can call returns it.

## 014. Addresses are masked in stored error text

- **Problem:** Mail servers quote the recipient in errors
  (`550 <bob@example.com> unknown`). That text was stored as `lastError` and
  shown to admins, who otherwise never see email addresses.
- **Decision:** Every error text stored by the automation code (delivery
  failures, n8n reports, error-workflow reports) passes through one function
  that masks addresses as `<email>` and caps the length. The reason stays,
  which is what an admin can act on.
- **Also:** n8n keeps no execution data for successful or manual runs, keeps
  failed runs for debugging, and prunes them after 7 days, so run history is
  not a second copy of recipients' addresses.

## 015. A repeated call from n8n gets the first answer

- **Problem:** Token ids were single use. When n8n's HTTP node retried after a
  lost response, it resent the same token and got 401. Re-signing would not
  help either: the claim had succeeded, so a new token got "already claimed",
  n8n skipped the email, and the notification failed 15 minutes later
  without ever being sent.
- **Decision:** The idempotency-key pattern. The first use of a token id runs
  the handler and stores its answer; a repeat returns that answer without
  running anything. A retry learns it holds the claim and sends the email; a
  replay changes nothing. If the handler fails on our side (500), the token id
  is released so the retry runs again.
- **Exception:** The overdue list is never repeated, because its answer holds
  email addresses that a replayed token must not get back. A repeat is a 401;
  that run fails visibly and the next one catches up.
