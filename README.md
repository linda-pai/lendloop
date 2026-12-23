# LendLoop

Borrow what you need. Lend what you don't.

LendLoop is a neighborhood tool-lending app built with **Next.js, Clerk, Convex and n8n**. Neighbors list tools, request them for a date range, approve or decline requests for their own tools, and mark loans returned. n8n sends request notifications and daily overdue reminders.

The CRUD is the easy part. Most of the effort went into three things, each backed by a test you can run:

- **Access control lives in the Convex functions.** The browser talks to Convex directly, so there is no server in between to rely on. Every function requires a signed-in user by default and checks ownership of the record it touches. Admins moderate; they cannot act as other users. (`npm test`, 25 checks)
- **The n8n integration is signed in both directions and verifiable.** Every message is an HS256 JWT with its own secret per direction, bound to an issuer, an audience, a purpose and a single-use id. A transactional outbox plus claim-before-send means no notification is lost or sent twice. (`npm run test:security`, 31 checks that forge, replay and tamper with requests)
- **Failures are visible.** Admins see every notification with its status, last error, when it was last tried and when it retries next, and can retry it. Each request shows which emails went out, for example "Overdue reminder sent to Bob · 2 days ago".

## Demo video

A 2-minute walkthrough, captioned, no sound needed:

https://github.com/user-attachments/assets/8ecfd822-fa42-4aa2-a6e8-24a3e9b76a58

| Time | What happens |
| --- | --- |
| 0:00 | Signed out: only tool names and categories |
| 0:20 | Approving a request; the tool shows its booked dates |
| 0:24 | A second neighbor (right): free dates by default, overlaps warned and blocked |
| 0:32 | The request appears live on the other side; each person gets only their own email |
| 0:40 | Bob tries to approve a request he is not part of: `NOT_FOUND` |
| 0:55 | `npm test`, then `npm run test:security`: a bare 401 for every forged call, the reasons only in the server log |
| 1:16 | n8n down: the notification is queued, the admin sees the error and next retry; Retry now sends one email |
| 1:36 | Overdue reminder run twice: one email |

## Contents

- [Demo video](#demo-video)
- [Quick start](#quick-start)
- [Try it](#try-it)
- [Environment variables](#environment-variables)
- [Architecture](#architecture)
- [Access control](#access-control)
- [Automation with n8n](#automation-with-n8n)
- [Security decisions](#security-decisions)
- [Data minimization](#data-minimization)
- [Tests](#tests)
- [Decisions, limitations and out of scope](#decisions-limitations-and-out-of-scope)
- [Production note](docs/PRODUCTION.md)
- [Troubleshooting](#troubleshooting)

## Quick start

About 15 minutes from clone to passing tests, much of it waiting for Docker and n8n's first start. You do one thing by hand (create a Clerk app); `npm run setup` does the rest.

### Prerequisites

- Node.js 22 or newer
- Docker Desktop, running, with at least 4 GB of memory available (Settings > Resources)
- A free [Clerk](https://clerk.com) account. No Convex account is needed: Convex runs locally.

### 1. Create a Clerk application

1. In the [Clerk Dashboard](https://dashboard.clerk.com), create an application with **Email** sign-in. LendLoop needs an email on every account: notifications go there, and an account without one is refused. Then open **User & authentication**, select the **Password** tab and turn off **Sign-up with password**, so accounts sign up and sign in with an email code and nobody needs a password (email sign-in uses **Email verification code** by default). On the same page, under **User model**, turn on **First and last name** and make it required: other users see you by that name, and email sign-up does not provide one (Google sign-in does).
2. Open **Integrations**, find **Convex** and activate it.
3. Open **Sessions > Customize session token** and make the claims exactly this:

   ```json
   {
     "aud": "convex",
     "email": "{{user.primary_email_address}}",
     "name": "{{user.full_name}}"
   }
   ```

   `aud` is what Convex checks to accept the token (`convex/auth.config.ts` expects `applicationID: "convex"`); without it every sign-in is rejected. `email` and `name` tell Convex who the user is: notifications go to that email, and an account without one is refused.

4. Open **API keys** and copy both keys into a new `.env.local`:

   ```bash
   cp .env.example .env.local
   # then paste NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY and CLERK_SECRET_KEY
   ```

### 2. Install and set up

```bash
npm install
npm run setup
```

`npm run setup` is safe to run again. It takes a few minutes, because each n8n command starts n8n inside the container. It:

1. Checks Node, Docker and the Clerk keys.
2. Creates a local Convex deployment if there is none. When Convex asks whether to log in, choose **Start without an account (run Convex locally)**, and accept the defaults for any other question.
3. Points Convex at your Clerk instance (the URL is derived from the publishable key) and at n8n.
4. Generates the two shared secrets, or reuses them if they exist, and stores each in Convex and in the matching n8n credential. **Secrets are passed on stdin and never written to disk, shell history or the terminal.**
5. Creates `n8n/.env` with n8n's encryption key (mode 600, gitignored) if it does not exist, and starts n8n and Mailpit.
6. Imports the n8n credentials and workflows with fixed ids, publishes the workflows and restarts n8n.
7. Checks that the webhook is live and refuses an unsigned call.

### 3. Run it

```bash
npm run dev      # Convex and Next.js together; keep it running
```

Open <http://localhost:3000>, click **Sign in to lend or borrow**, then **Sign up** (a new Clerk app has no accounts yet). With a Clerk development instance, an email like `you+clerk_test@example.com` is verified with the code `424242`, no real inbox needed.

### 4. Add demo data

After you have signed up, in a second terminal:

```bash
npm run seed
```

This adds two demo neighbors (Alice and Bob), their tools, requests between you and them, and a loan of Bob's ladder that is overdue.

You are still a **regular user**: no Admin link. When you want the admin page, run `npm run seed:admin`. Roles can only change from the CLI, never from the app.

If you signed up a second account before seeding, name yours: `npx convex run seed:run '{"yourEmail":"you+clerk_test@example.com"}'`.

To start over, `npm run seed:reset` clears the demo data (accounts stay, as regular users), then `npm run seed` again. Mailpit has a **Delete all** button for old emails.

### 5. Run the tests

```bash
npm test                 # 40 checks, no services needed
npm run test:security    # 31 checks against the running Convex and n8n
```

| Service | URL | Notes |
| --- | --- | --- |
| App | <http://localhost:3000> | Use `localhost`, not `127.0.0.1` |
| Mailpit | <http://127.0.0.1:8025> | Every email lands here; in memory, cleared on restart |
| n8n editor | <http://127.0.0.1:5678> | Optional, to look at the workflows or run the overdue reminder by hand. Create a local owner account on first visit: any email (nothing is sent), any name, a password of 8+ characters with a number and a capital. Forgot it? `docker compose -f n8n/docker-compose.yml exec n8n n8n user-management:reset` (workflows and credentials stay). |
| Convex dashboard | printed by `npm run dev` | Data, logs, scheduled functions |

## Try it

### Both sides, in two windows

The best way to see LendLoop is as two neighbors at once, side by side. Everything happens in the app; no commands needed.

1. **Window 1** is you, after `npm run seed`. You own a Circular saw, and Alice has asked to borrow it.
2. **Window 1**, **Incoming requests**: **Approve** Alice's request. Mailpit (<http://127.0.0.1:8025>) gets the approval email for Alice. In **All tools**, the saw is still Available, with "Booked" and Alice's dates underneath.
3. **Window 2**: open <http://localhost:3000> in a **different browser** (or a guest profile) and sign up as `you2+clerk_test@example.com` (code `424242`). This is a new, regular neighbor. Two private windows of the same browser share their cookies, so they would be the same person.
4. **Window 2**, **All tools**: request the **Circular saw**. The form lists Alice's booked dates and opens on free ones. Pick dates that overlap hers: it warns you and disables **Send request**. Pick free dates and send.
5. **Window 1**, **Incoming requests**: the request appears without a reload, and Mailpit has the "New borrow request" email, addressed to you only.
6. **Window 1**: **Approve**. Window 2's **My requests** turns Booked, with "Approval email sent to you", and Mailpit has the approval email for `you2`.
7. **Window 1**: **Mark returned** once a loan is active.

Try the other paths the same way: decline a request, cancel one from window 2, or list a tool in window 2 (**My listings**) and borrow it from window 1.

### More to try

| What | How |
| --- | --- |
| Public page | Sign out. Only tool names and categories are shown. |
| Availability | **All tools** shows Available, Booked (with dates), On loan or Overdue per tool. Bob's ladder is overdue in your name. |
| Automation activity | Every request shows which emails went out, for example "Approval email sent to you · 2 minutes ago". |
| Overdue reminder | In the n8n editor, open **LendLoop: overdue reminders** and click **Execute workflow**. Mailpit gets one reminder for Bob's ladder. Run it again: nothing new. |
| Admin | `npm run seed:admin`, then reload window 1: an **Admin** link appears. Remove any listing, see all loans, mark Trusted Lenders, watch the automation panel. Window 2 stays regular: `/admin` and every admin function refuse it. On the regular pages admins get no extra rights over other people's tools, requests or loans. |
| Failure handling (admin) | `npm run n8n:down`, create a request in window 2, open **Admin** in window 1. The notification is Queued with the error and "Next try in ...". `npm run n8n:up`, click **Retry now**: Sent, one email. |

### Without a second window

The seed also adds two demo neighbors, Alice Chen and Bob Lin, with pending requests between you and them. They cannot sign in, so these commands play them. Each calls the app's ordinary functions with the neighbor's identity, through the same access checks as a signed-in user:

```bash
npm run demo:approve   # Alice or Bob approves your newest pending request
npm run demo:decline   # ... or declines it
npm run demo:return    # ... or marks a tool you borrowed from them as returned
```

To watch the access checks refuse someone, call a function as a neighbor who is not part of the request. Find a request id as Bob, then try to approve it as Alice:

```bash
npx convex run requests:listIncoming '{}' --identity '{"tokenIdentifier":"seed|bob","issuer":"seed","subject":"bob","name":"Bob Lin"}'
npx convex run requests:approve '{"requestId":"<id>"}' --identity '{"tokenIdentifier":"seed|alice","issuer":"seed","subject":"alice","name":"Alice Chen"}'
```

Alice is not part of that request, so the call fails with `NOT_FOUND`, exactly as if the id did not exist.

## Environment variables

Secrets are never in code or in exported workflows. `.env*` files are gitignored except `.env.example`.

| Variable | Where it lives | Set by | Purpose |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | `.env.local` | You | Clerk in the browser (public) |
| `CLERK_SECRET_KEY` | `.env.local` | You | Clerk on the server; never sent to the browser |
| `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL`, `NEXT_PUBLIC_CONVEX_SITE_URL` | `.env.local` | Convex CLI | Which local deployment to use |
| `CLERK_FRONTEND_API_URL` | Convex env | `npm run setup` | Lets Convex verify Clerk tokens (JWKS) |
| `N8N_WEBHOOK_BASE_URL` | Convex env | `npm run setup` | Where Convex sends notifications (`http://127.0.0.1:5678`) |
| `N8N_OUTBOUND_SECRET` | Convex env + n8n credential "LendLoop outbound (Convex to n8n)" | `npm run setup` | Signs Convex to n8n messages |
| `N8N_INBOUND_SECRET` | Convex env + n8n credential "LendLoop inbound (n8n to Convex)" | `npm run setup` | Signs n8n to Convex messages |
| `APP_BASE_URL` | Convex env, optional | You | Base of links in emails; defaults to `http://localhost:3000` |
| `N8N_ENCRYPTION_KEY` | `n8n/.env` | `npm run setup` | n8n encrypts stored credentials with it. Keep it: changing it makes them unreadable. |

Convex reads its own environment, not `.env.local`. The variables are declared in `convex/convex.config.ts`, so a missing required one fails the deploy instead of failing at runtime. List them with `npx convex env list`.

## Architecture

```
                 sign in                       JWKS (verify tokens)
  Browser  ─────────────────▶  Clerk  ◀──────────────────────────┐
  Next.js :3000                                                   │
     │  queries and mutations, with the Clerk JWT (WebSocket)     │
     ▼                                                            │
  Convex local backend  ──────────────────────────────────────────┘
    :3210  functions (auth wrappers, per-record checks)
    :3211  HTTP actions for n8n (signature, purpose, single-use id)
    database (7 tables) · scheduler (delivery, retries) · hourly cron
     │  ▲
     │  │  notify: JWT signed with the outbound secret
     ▼  │  claim, report, overdue list: JWT signed with the inbound secret
  n8n :5678  (Docker)  ──── SMTP ────▶  Mailpit :8025  (Docker)
    request notifications · daily overdue reminders · error handler
```

Convex is the only place with state. The browser and n8n read and write it only through authenticated calls. n8n's job is to send email: it asks Convex before every send and reports the result afterwards.

| Part | Role |
| --- | --- |
| Next.js 16 (App Router) | Pages and navigation. No API routes: the browser calls Convex directly. `src/proxy.ts` only sends signed-in visitors from `/` to `/tools`. |
| Clerk | Sign-in and session tokens. Custom claims carry the user's email and name. |
| Convex | Functions, database, scheduler, cron and HTTP endpoints for n8n. |
| n8n | Three workflows. Credentials hold the secrets. |
| Mailpit | Catches all email locally. Its SMTP port is reachable only inside Docker. |

```
convex/
  schema.ts              7 tables and their indexes
  lib/functions.ts       auth wrappers: userQuery, adminMutation, ...
  lib/auth.ts            per-record checks: assertToolOwner, assertRequestParty, assertLoanParty
  lib/automationTokens.ts  JWT signing and verification for n8n
  lib/outbox.ts          queueing and scheduling notifications
  tools.ts requests.ts loans.ts users.ts    the app
  automation.ts          delivery, retries, claims, admin overview
  http.ts                endpoints for n8n
  seed.ts                demo data
  rbac.test.ts           access control and data minimization tests
src/app/                 pages; (app)/ holds the signed-in views
n8n/
  docker-compose.yml     n8n 3.6.6 and Mailpit, pinned, bound to 127.0.0.1
  workflows/             exported workflows (no secrets, credentials by id)
scripts/
  setup.mjs              one-command setup
  security-check.mjs     end-to-end security checks
docs/
  DECISIONS.md           decision log
  PRODUCTION.md          production note
```

### Data model

A **request** is an intent; a **loan** is the fact that a tool left its owner. Availability, overdue reminders and conflict checks only look at loans. Both are written in one transaction.

| Table | Holds | Indexes |
| --- | --- | --- |
| `users` | Clerk token identifier, name, email (optional), role, Trusted Lender flag | `by_token` |
| `tools` | Owner, name, category, condition, description, status (soft delete) | `by_status_and_category`, `by_owner_and_status` |
| `borrowRequests` | Tool, borrower, owner, dates, status | `by_borrower`, `by_owner_and_status`, `by_tool_and_status` |
| `loans` | Request, tool, borrower, lender, start and due date, status | `by_request`, `by_tool_and_status`, `by_borrower`, `by_lender`, `by_status_and_dueDate` |
| `automationEvents` | Outbox: kind, idempotency key, status, attempts, last error, last and next attempt | `by_key`, `by_status`, `by_request`, `by_loan` |
| `automationFailures` | Failed n8n runs reported by the error workflow | |
| `usedTokenIds` | JWT ids already used, until they expire | `by_jti`, `by_expiresAt` |

Dates are `YYYY-MM-DD` strings: loans are by day, strings compare correctly, and no timezone can shift a date. Whether a loan is booked, on loan or overdue depends on "today", which the browser decides: a Convex query that read the clock could not be cached.

## Access control

Two layers, both inside Convex functions. The UI hides buttons for convenience only.

**Who you are.** Every function is built from a wrapper in `convex/lib/functions.ts`:

| Wrapper | Requires |
| --- | --- |
| `userQuery`, `userMutation` | Signed in and registered; the user record is `ctx.user` |
| `adminQuery`, `adminMutation` | The same, and `role === "admin"` |
| `identityMutation` | Signed in, maybe not registered yet (only `users.store`) |
| `publicQuery` | Nothing. Each use explains why it is safe and returns an explicit projection. |

An ESLint rule forbids importing the raw `query` and `mutation` builders anywhere else, so a new function is authenticated unless its author deliberately picks `publicQuery`.

**What you may touch.** Each function calls a helper from `convex/lib/auth.ts` for the specific record:

- `assertToolOwner`: only the owner edits or deletes a tool. Others get `FORBIDDEN`: tools are public, so their existence is no secret.
- `assertRequestParty`, `assertLoanParty`: only the two people involved see or act on a request or loan, and each side only does its part (the owner approves or declines, the borrower cancels, the lender marks returned). Anyone else gets `NOT_FOUND`, exactly as for an id that does not exist, so ids cannot be probed.

**Admins moderate, they do not act as users.** An admin can remove any listing, see all loans and mark Trusted Lenders, but cannot edit another user's tool, approve their requests or mark their loans returned. Roles change only through the internal `users.setRole`, which no client can call. Sign-up always creates a regular user, and no function accepts a user id or role from the client.

Expected failures are `ConvexError({ code, message })` with a fixed set of codes (`UNAUTHENTICATED`, `USER_NOT_REGISTERED`, `FORBIDDEN`, `NOT_FOUND`, `INVALID_INPUT`, `CONFLICT`). Anything else reaches the client as a generic "Server Error".

## Automation with n8n

Three workflows live in `n8n/workflows/` and are imported by `npm run setup`.

**Request notifications (Convex pushes).**

1. A mutation that creates or changes a request writes an `automationEvents` row in the **same transaction** (transactional outbox) and schedules delivery.
2. `automation.deliver` signs the minimal email fields into a JWT and POSTs it to the n8n webhook. The body is `{}`: the claims are the message, so the signature covers all of it.
3. n8n verifies the token (webhook JWT auth, then purpose, issuer, audience and expiry).
4. n8n **claims** the event from Convex. Only the first claim succeeds; if the event is already claimed or sent, n8n answers 200 and sends nothing.
5. n8n sends the email and reports `sent`. Reporting twice changes nothing.

**Daily overdue reminders (n8n pulls).** Every day at 09:00 (Asia/Taipei), n8n asks Convex for overdue loans, claims each reminder with the key `reminder:<loanId>:<date>`, sends it and reports the result. One loan gets at most one reminder a day, so a second run the same day sends nothing. A failed email takes the error branch and does not stop the other reminders.

**Error handler.** Both workflows name it as their error workflow. It emails the admin and records the workflow, node, message and execution id in Convex, where the admin page shows it.

**Retries and failure visibility.**

| | |
| --- | --- |
| Convex to n8n | 5 attempts with backoff of 30 s, 2 min, 10 min and 30 min, then `failed` |
| Inside n8n | Calls to Convex and SMTP retry 3 times, 5 s apart |
| One retry chain per event | The event stores its scheduled job; a manual retry cancels it before scheduling a new one |
| Unknown outcome | If Convex times out (60 s) after n8n claimed the event, the email may be out. The event stays claimed instead of being re-queued; n8n reports `sent`, or after 15 minutes the hourly cleanup marks it `failed` for an admin to decide. A late email beats a duplicate. |
| Admin page | Status, attempts, the full last error, "Tried 23 min ago / Next try in 7 minutes", Retry for failed and queued notifications, and failed n8n runs |
| Per request | Both parties see which emails went out and when, without addresses or error text |

## Security decisions

**Signed messages** (`convex/lib/automationTokens.ts`, `convex/http.ts`):

| | Convex to n8n | n8n to Convex |
| --- | --- | --- |
| Algorithm | HS256; the verifier accepts nothing else | HS256 |
| Secret | `N8N_OUTBOUND_SECRET` | `N8N_INBOUND_SECRET` |
| Issuer / audience | `lendloop-convex` / `lendloop-n8n` | `lendloop-n8n` / `lendloop-convex` |
| Lifetime | 5 minutes | 5 minutes, and `iat` no older than 5 minutes |
| Bound to | `purpose: request.notify` | one purpose per endpoint, such as `event.claim` |
| Replay | Harmless: the claim lets one send through | Each `jti` runs once: a repeat gets the first answer (claims, reports) or a 401 (the overdue list, whose answer holds addresses) |

- **JWT rather than a custom HMAC header**: n8n verifies and signs JWTs natively, the secret stays in n8n's encrypted credential store, and exports reference credentials only by id. A custom HMAC would need a Code node that reads the secret, which means opening environment access in n8n.
- **One secret per direction**: a leaked secret only lets an attacker forge one direction. A token Convex sends to n8n is rejected if bounced back to Convex.
- **Rejections say nothing**: Convex answers `401 {"error":"unauthorized"}` whatever failed; the reason goes to the Convex logs.
- **Retries are safe**: if n8n retries a call after losing the response, it resends the same token and gets the stored first answer, so a claim that succeeded is not mistaken for someone else's (the idempotency-key pattern, decision 015).

**Threat model.**

| Threat | Mitigation | Evidence |
| --- | --- | --- |
| A user calls another user's mutation from DevTools | Identity and ownership checked in every Convex function | `npm test` |
| Probing private ids through error messages | Non-participants get `NOT_FOUND` | `npm test` |
| A user makes themselves admin | Roles change only through an internal mutation | `npm test` |
| Forged notification to the webhook | n8n verifies the JWT, then purpose, issuer, audience, expiry | `test:security` |
| Forged report to Convex ("sent") | Signature, purpose and single-use id on every endpoint | `test:security` |
| Captured request replayed | A repeated `jti` runs nothing: same answer, or 401 where the answer holds addresses; claim-before-send on n8n | `test:security`, `npm test` |
| `alg: none` or algorithm switching | Verifier pinned to HS256 | `test:security` |
| Tampered payload | Signature check | `test:security` |
| Token reused on another endpoint | `purpose` bound to the route | `test:security` |
| n8n used as an SSRF pivot | SSRF protection on; only `host.docker.internal` and `mailpit` allowed | `n8n/docker-compose.yml` |
| A workflow node reads environment secrets | `N8N_BLOCK_ENV_ACCESS_IN_NODE=true` | `n8n/docker-compose.yml` |
| Services reachable from the network | Every port bound to `127.0.0.1`; SMTP not published | `n8n/docker-compose.yml` |
| Secrets in git or exported workflows | Gitignored env files; setup passes secrets on stdin; exports and full history scanned | repo |
| Email links abused for phishing or leaking data | Links are built in Convex inside the signed payload and point to pages behind sign-in, with no ids or tokens | `convex/automation.ts` |
| Malicious or oversized input | Validators on every argument; trimmed text with length limits; date format and a 30-day maximum | `npm test` |

## Data minimization

Each party gets the least it needs to do its job.

| Who | Sees | Does not see |
| --- | --- | --- |
| Signed-out visitor | Tool names and categories | Owners, details, any id |
| Signed-in user | Tool details, owners' display names and Trusted badges, their own requests and loans | Anyone's email; other people's requests; who booked a tool (only the dates) |
| The two parties of a request | Each other's display name; which notifications went out and when | Each other's email; delivery error text |
| Admin | All loans, user names and roles, automation events and errors | Users' email addresses, also masked in error text |
| n8n | The recipient's own email and name, the other party's display name, tool name, dates, status, a link | The other party's email, user ids, roles, anything else |

The notification payload is exactly nine fields, and a test fails if one is added. Mail servers quote addresses in their errors, so every stored error text is masked (`<email>`) before an admin sees it. n8n keeps no execution data for successful or manual runs and prunes failed runs after 7 days, so its history is not a second copy of recipients' addresses. Another test checks that no email address appears in anything a user can read. Emails link to pages behind sign-in without ids, so a forwarded email reveals nothing beyond its own text. Mailpit keeps mail in memory only, and seed users use `example.com` addresses with `seed|` token identifiers that cannot match a real sign-in.

The same habits matter more in healthcare: notifications without clinical details, a BAA with every vendor that touches personal data, and scrubbed logs and monitoring. See the [production note](docs/PRODUCTION.md).

## Tests

| Command | What | Needs |
| --- | --- | --- |
| `npm test` | 25 access control and data minimization checks on real Convex functions (`convex-test`), 3 on repeated calls from n8n, 2 on the demo seed, and 10 on the date and status logic | Nothing but `npm install`; under a second |
| `npm run test:security` | 19 checks on the Convex endpoints, 3 on the outbox, 9 on the n8n webhook | Convex and n8n running |

- The access tests sign in as Alice (lender), Bob (borrower), Carol (an unrelated neighbor) and an admin who is part of nothing, and assert the **error code**, not just that something threw.
- The security checks read the two secrets from your Convex deployment (`npx convex env get`), never print them, refuse to run against anything but localhost, and include a positive control: a correctly signed request must succeed, so a check cannot pass just because a service is down. The n8n part ends by asking Mailpit whether anything reached the test address.
- Removing the ownership check or the admin check makes `npm test` fail immediately, and so does removing the stored answer for repeated n8n calls.

## Decisions, limitations and out of scope

Every decision, the alternatives and the trade-off are in [docs/DECISIONS.md](docs/DECISIONS.md). In short:

| Decision | Instead of | Why |
| --- | --- | --- |
| Local Convex deployment | Convex cloud | Reviewers need no Convex account |
| `users.store` on sign-in | Clerk webhook | No public URL or extra secret locally; webhooks belong in production |
| Roles in Convex | Clerk metadata | Read in the same transaction as the check that uses them |
| Admins moderate only | Admins can do anything | Least privilege, smaller blast radius |
| Requests and loans separate | One table with statuses | Simpler queries and conflict checks |
| Soft delete | Hard delete | Active loans keep their tool; audit trail |
| Real email to Mailpit | Logged mock | The SMTP path and its failures are real |
| HS256 JWT, one secret per direction | Custom HMAC header | Native in n8n, secrets stay in its credential store |
| Outbox and claim-before-send | Calling the webhook from the mutation | Nothing lost, nothing sent twice |
| Keep a timed-out claim | Re-send on timeout | A duplicate email is worse than a late one |

**Known limitations**

- If n8n crashes after sending an email and before reporting it, the event becomes `failed` after 15 minutes, and an admin retry would send a second email. Closing this needs an idempotent mail provider.
- Name changes and deleted accounts in Clerk are not synced to Convex.
- n8n does not track used token ids; a replay to n8n within 5 minutes is stopped by the claim instead.
- The native date picker cannot grey out booked days; the form warns instead.
- No rate limiting, no CI, no browser tests yet.
- "Today" follows the browser's timezone; reminders run at 09:00 Asia/Taipei.

**Out of scope**: messaging between users, photos, location search, deposits and payments, ratings, other notification channels, multi-tenant communities, deployment and monitoring (see the production note).

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `No CONVEX_DEPLOYMENT set` | Run Convex commands from the project root, not from `n8n/`. |
| Webhook check fails in `npm run setup`, or n8n answers 503 | n8n is still starting. On a busy machine its first start takes minutes. Give Docker more memory, stop other containers, and run `npm run setup` again. |
| `Connection refused` to `127.0.0.1:5678` | Docker Desktop stopped. Start it, then `npm run n8n:up`. |
| The app on `127.0.0.1:3000` hangs | Use `http://localhost:3000`. |
| Signed in, but the app keeps loading or Convex logs reject the token | The session token needs `"aud": "convex"` (Quick start, step 1.3). Sign out and in again after changing it. |
| Signed in, but pages say you are not registered, or names are missing | Check `email` and `name` in the session token claims (Quick start, step 1.3), then sign out and in again. |
| Your name shows as "Neighbor" | Clerk did not collect a name. Turn on **First and last name** (Quick start, step 1.1), add your name under **Manage account** in the user menu, then sign out and in again. |
| A notification stays Queued | The admin page shows the error and the next try. Fix the cause and click **Retry now**. |
| `npm run seed` says data already exists | Run `npm run seed:reset` first, then `npm run seed`. |
| n8n logs | `npm run n8n:logs` |

Do not run `docker compose down -v` unless you want to delete n8n's data. Do not change `N8N_ENCRYPTION_KEY` after setup: n8n could no longer read its credentials. Re-running `npm run setup` restores both.
