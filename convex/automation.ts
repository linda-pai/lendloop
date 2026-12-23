// Convex side of the n8n integration.
//
// Request notifications (Convex -> n8n):
//   a mutation queues an automationEvents row in the same transaction as the
//   change it describes (lib/outbox.ts), and schedules `deliver`. `deliver` signs the
//   event and POSTs it to the n8n webhook, retrying with backoff. n8n claims
//   the event before sending the email and reports the result afterwards.
//
// Overdue reminders (n8n -> Convex, daily):
//   n8n asks for overdue loans, claims one reminder per loan per day, sends it
//   and reports the result.
//
// The HTTP endpoints in ./http.ts verify n8n's signature, then call the
// internal functions below. None of these are reachable from a browser.
import { v } from "convex/values";
import { env, internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { signForN8n } from "./lib/automationTokens";
import { fail } from "./lib/errors";
import { adminMutation, adminQuery } from "./lib/functions";
import { findEventByKey, scheduleDelivery } from "./lib/outbox";

const MAX_DELIVERY_ATTEMPTS = 5;
// Longer than n8n's worst case (claim, email with retries, report back), so a
// timeout is rare. A timeout still leaves the outcome unknown; see below.
const DELIVERY_TIMEOUT_MS = 60_000;
// Wait before retry n (after attempt n failed): 30 s, 2 min, 10 min, 30 min.
const RETRY_DELAYS_MS = [30_000, 120_000, 600_000, 1_800_000];
const STALE_CLAIM_MS = 15 * 60_000;
const MAX_TEXT = 500;

// Links in emails point to pages that need a sign-in and carry no ids or
// tokens, so a forwarded email reveals nothing beyond its own text. They are
// built here and travel inside the signed payload, so they cannot be swapped
// for a phishing URL on the way to n8n.
const appUrl = (path: string) =>
  `${(env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "")}${path}`;

// Error text is kept in the database and shown to admins. Mail servers often
// quote the recipient's address in errors ("550 <bob@example.com> unknown"),
// so addresses are masked before anything is stored. The reason stays.
const EMAIL_ADDRESS = /[^\s<>()[\]"',;:@]+@[^\s<>()[\]"',;:@]+\.[a-z]{2,}/gi;
const clip = (text: string) => {
  const masked = text.replace(EMAIL_ADDRESS, "<email>");
  return masked.length > MAX_TEXT ? `${masked.slice(0, MAX_TEXT)}...` : masked;
};

// ---------------------------------------------------------------------------
// Delivery to n8n.

/**
 * What n8n needs to send one email, and nothing more: the recipient's own
 * email and name, the other party's display name, the tool and the dates.
 * Null when the event is no longer waiting for delivery.
 */
export const deliveryPayload = internalQuery({
  args: { eventId: v.id("automationEvents") },
  handler: async (ctx, { eventId }) => {
    const event = await ctx.db.get("automationEvents", eventId);
    if (!event || event.status !== "queued" || !event.requestId || !event.recipientId) return null;
    const request = await ctx.db.get("borrowRequests", event.requestId);
    const recipient = await ctx.db.get("users", event.recipientId);
    if (!request || !recipient) return null;
    const otherId = recipient._id === request.ownerId ? request.borrowerId : request.ownerId;
    const [tool, other] = await Promise.all([
      ctx.db.get("tools", request.toolId),
      ctx.db.get("users", otherId),
    ]);
    const recipientIsOwner = recipient._id === request.ownerId;
    return {
      eventKey: event.key,
      requestStatus: event.requestStatus ?? request.status,
      actionUrl: appUrl(recipientIsOwner ? "/incoming" : "/requests"),
      recipientEmail: recipient.email,
      recipientName: recipient.name,
      otherPartyName: other?.name ?? "A neighbor",
      toolName: tool?.name ?? "a tool",
      startDate: request.startDate,
      endDate: request.endDate,
    };
  },
});

export const deliver = internalAction({
  args: { eventId: v.id("automationEvents") },
  handler: async (ctx, { eventId }) => {
    const payload = await ctx.runQuery(internal.automation.deliveryPayload, { eventId });
    if (!payload) return; // already claimed, sent or given up

    let error: string | null = null;
    let outcomeUnknown = false;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), DELIVERY_TIMEOUT_MS);
    try {
      const token = await signForN8n({ purpose: "request.notify", ...payload }, env.N8N_OUTBOUND_SECRET);
      const res = await fetch(`${env.N8N_WEBHOOK_BASE_URL}/webhook/lendloop-request-event`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: "{}", // the signed token carries the message
        signal: controller.signal,
      });
      if (!res.ok) error = `n8n responded ${res.status}`;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      // We gave up waiting. n8n may still be sending, or may already have sent.
      outcomeUnknown = controller.signal.aborted;
    } finally {
      clearTimeout(timeout);
    }
    if (error) {
      await ctx.runMutation(internal.automation.recordDeliveryFailure, { eventId, error, outcomeUnknown });
    }
  },
});

/**
 * Schedules a retry with backoff, or gives up after MAX_DELIVERY_ATTEMPTS.
 *
 * If we timed out after n8n had already claimed the event, the email may have
 * gone out. Re-queueing would risk a duplicate, so the event stays claimed:
 * n8n reports "sent" when it finishes, and if it never does, the hourly
 * cleanup marks it failed for an admin to retry. A duplicate email is worse
 * than a late one.
 */
export const recordDeliveryFailure = internalMutation({
  args: { eventId: v.id("automationEvents"), error: v.string(), outcomeUnknown: v.optional(v.boolean()) },
  handler: async (ctx, { eventId, error, outcomeUnknown }) => {
    const event = await ctx.db.get("automationEvents", eventId);
    if (!event || event.status === "sent" || event.status === "failed") return;
    const now = Date.now();
    if (outcomeUnknown && event.status === "claimed") {
      await ctx.db.patch("automationEvents", eventId, {
        lastAttemptAt: now,
        lastError: clip(`Timed out waiting for n8n, result unknown: ${error}`),
      });
      return;
    }
    const attempts = event.attempts + 1;
    if (attempts >= MAX_DELIVERY_ATTEMPTS) {
      await ctx.db.patch("automationEvents", eventId, {
        status: "failed",
        attempts,
        lastError: clip(error),
        lastAttemptAt: now,
        failedAt: now,
        nextAttemptAt: undefined,
        deliveryJobId: undefined,
      });
      return;
    }
    await ctx.db.patch("automationEvents", eventId, {
      status: "queued", // a claim that failed mid-way can be claimed again
      attempts,
      lastError: clip(error),
      lastAttemptAt: now,
    });
    await scheduleDelivery(ctx, event, RETRY_DELAYS_MS[attempts - 1]);
  },
});

// ---------------------------------------------------------------------------
// Called by the HTTP endpoints after n8n's signature is verified.

/** Records a JWT id; false if it was already used (a replay). */
async function findTokenId(ctx: MutationCtx, jti: string) {
  return await ctx.db
    .query("usedTokenIds")
    .withIndex("by_jti", (q) => q.eq("jti", jti))
    .unique();
}

/**
 * Records a token id on first use. A repeat gets the answer stored for the
 * first use, if there is one, so the caller can return it unchanged.
 */
export const consumeTokenId = internalMutation({
  args: { jti: v.string(), expiresAt: v.number() },
  handler: async (ctx, { jti, expiresAt }) => {
    const seen = await findTokenId(ctx, jti);
    if (seen) return { fresh: false, response: seen.response ?? null };
    await ctx.db.insert("usedTokenIds", { jti, expiresAt });
    return { fresh: true, response: null };
  },
});

/** Stores the answer to a token, so a repeat of the same call gets it again. */
export const rememberTokenResponse = internalMutation({
  args: { jti: v.string(), status: v.number(), body: v.string() },
  handler: async (ctx, { jti, status, body }) => {
    const seen = await findTokenId(ctx, jti);
    if (seen) await ctx.db.patch("usedTokenIds", seen._id, { response: { status, body } });
  },
});

/** The call failed on our side: let a retry with the same token run again. */
export const releaseTokenId = internalMutation({
  args: { jti: v.string() },
  handler: async (ctx, { jti }) => {
    const seen = await findTokenId(ctx, jti);
    if (seen && !seen.response) await ctx.db.delete("usedTokenIds", seen._id);
  },
});

/** n8n takes a queued request notification. Only the first claim wins. */
export const claimEvent = internalMutation({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    const event = await findEventByKey(ctx, key);
    if (!event || event.kind !== "request_notification") return { claimed: false, reason: "not_found" };
    if (event.status !== "queued") return { claimed: false, reason: event.status };
    const now = Date.now();
    await ctx.db.patch("automationEvents", event._id, {
      status: "claimed",
      claimedAt: now,
      lastAttemptAt: now,
      nextAttemptAt: undefined,
    });
    return { claimed: true, reason: null };
  },
});

/** Overdue loans that have no reminder claimed or sent for `today`. */
export const listOverdue = internalQuery({
  args: { today: v.string() },
  handler: async (ctx, { today }) => {
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_and_dueDate", (q) => q.eq("status", "active").lt("dueDate", today))
      .take(200);
    const due = [];
    for (const loan of loans) {
      const event = await findEventByKey(ctx, `reminder:${loan._id}:${today}`);
      if (event && (event.status === "claimed" || event.status === "sent")) continue;
      const [borrower, tool, lender] = await Promise.all([
        ctx.db.get("users", loan.borrowerId),
        ctx.db.get("tools", loan.toolId),
        ctx.db.get("users", loan.lenderId),
      ]);
      if (!borrower) continue;
      const daysOverdue = Math.round(
        (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${loan.dueDate}T00:00:00Z`)) / 86_400_000,
      );
      due.push({
        loanId: loan._id,
        date: today,
        borrowerEmail: borrower.email,
        borrowerName: borrower.name,
        lenderName: lender?.name ?? "the lender",
        toolName: tool?.name ?? "a tool",
        dueDate: loan.dueDate,
        daysOverdue,
        actionUrl: appUrl("/requests"),
      });
    }
    return due;
  },
});

/** n8n takes today's reminder for one loan. At most one per loan per day. */
export const claimReminder = internalMutation({
  args: { loanId: v.string(), date: v.string() },
  handler: async (ctx, { loanId, date }) => {
    const id = ctx.db.normalizeId("loans", loanId);
    const loan = id ? await ctx.db.get("loans", id) : null;
    if (!loan) return { claimed: false, reason: "not_found" };
    if (loan.status !== "active" || loan.dueDate >= date) return { claimed: false, reason: "not_overdue" };

    const key = `reminder:${loan._id}:${date}`;
    const event = await findEventByKey(ctx, key);
    const now = Date.now();
    if (!event) {
      await ctx.db.insert("automationEvents", {
        kind: "overdue_reminder",
        key,
        status: "claimed",
        loanId: loan._id,
        recipientId: loan.borrowerId,
        attempts: 1,
        claimedAt: now,
        lastAttemptAt: now,
      });
      return { claimed: true, reason: null };
    }
    if (event.status === "failed") {
      await ctx.db.patch("automationEvents", event._id, {
        status: "claimed",
        attempts: event.attempts + 1,
        claimedAt: now,
        lastAttemptAt: now,
      });
      return { claimed: true, reason: null };
    }
    return { claimed: false, reason: event.status };
  },
});

/**
 * n8n reports the outcome of a claimed event. Idempotent: reporting "sent"
 * twice changes nothing. For request notifications a failure is retried by
 * Convex (the webhook call fails too), so only the error text is kept here.
 */
export const completeEvent = internalMutation({
  args: {
    key: v.string(),
    outcome: v.union(v.literal("sent"), v.literal("failed")),
    error: v.optional(v.string()),
  },
  handler: async (ctx, { key, outcome, error }) => {
    const event = await findEventByKey(ctx, key);
    if (!event) return { ok: false, reason: "not_found" };
    if (event.status === "sent") return { ok: true, reason: "already_sent" };
    const now = Date.now();
    if (outcome === "sent") {
      await ctx.db.patch("automationEvents", event._id, {
        status: "sent",
        sentAt: now,
        lastError: undefined,
        nextAttemptAt: undefined,
        deliveryJobId: undefined,
      });
      return { ok: true, reason: null };
    }
    const lastError = clip(error ?? "n8n reported a failure");
    if (event.kind === "overdue_reminder") {
      await ctx.db.patch("automationEvents", event._id, { status: "failed", failedAt: now, lastError });
    } else {
      await ctx.db.patch("automationEvents", event._id, { lastError });
    }
    return { ok: true, reason: null };
  },
});

/** From the n8n error workflow. */
export const recordWorkflowFailure = internalMutation({
  args: { workflow: v.string(), node: v.string(), message: v.string(), executionId: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.insert("automationFailures", {
      workflow: clip(args.workflow),
      node: clip(args.node),
      message: clip(args.message),
      executionId: clip(args.executionId),
    });
  },
});

// ---------------------------------------------------------------------------
// Housekeeping (hourly cron).

export const cleanup = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const expired = await ctx.db
      .query("usedTokenIds")
      .withIndex("by_expiresAt", (q) => q.lt("expiresAt", now))
      .take(500);
    for (const row of expired) await ctx.db.delete("usedTokenIds", row._id);

    // A claim with no reported result means n8n died mid-run. Surface it
    // instead of leaving it "claimed" forever.
    const claimed = await ctx.db
      .query("automationEvents")
      .withIndex("by_status", (q) => q.eq("status", "claimed"))
      .take(200);
    for (const event of claimed) {
      if ((event.claimedAt ?? 0) < now - STALE_CLAIM_MS) {
        await ctx.db.patch("automationEvents", event._id, {
          status: "failed",
          failedAt: now,
          nextAttemptAt: undefined,
          lastError: "No result reported by n8n within 15 minutes",
        });
      }
    }
  },
});

// ---------------------------------------------------------------------------
// Admin visibility: failures must never be silent.

export const adminOverview = adminQuery({
  args: {},
  handler: async (ctx) => {
    const [events, failures] = await Promise.all([
      ctx.db.query("automationEvents").order("desc").take(50),
      ctx.db.query("automationFailures").order("desc").take(20),
    ]);
    return {
      events: events.map((e) => ({
        _id: e._id,
        kind: e.kind,
        key: e.key,
        status: e.status,
        attempts: e.attempts,
        lastError: e.lastError ?? null,
        createdAt: e._creationTime,
        sentAt: e.sentAt ?? null,
        lastAttemptAt: e.lastAttemptAt ?? null,
        nextAttemptAt: e.nextAttemptAt ?? null,
      })),
      failures: failures.map((f) => ({
        _id: f._id,
        workflow: f.workflow,
        node: f.node,
        message: f.message,
        executionId: f.executionId,
        at: f._creationTime,
      })),
    };
  },
});

/**
 * Admin re-queues a request notification that gave up, after fixing whatever
 * broke (n8n down, bad credential). It gets a fresh set of attempts.
 * Overdue reminders are not retried here: n8n drives them, and the next daily
 * run claims a failed reminder again on its own.
 */
export const adminRetry = adminMutation({
  args: { eventId: v.id("automationEvents") },
  handler: async (ctx, { eventId }) => {
    const event = await ctx.db.get("automationEvents", eventId);
    if (!event) fail("NOT_FOUND");
    if (event.kind !== "request_notification") {
      fail("INVALID_INPUT", "Reminders are retried by the next daily run");
    }
    // Failed: start over with a fresh set of attempts. Queued: skip the wait.
    // Either way the scheduled retry is replaced, not added to. If an attempt
    // is already in flight, both reach n8n, and the claim lets only one send.
    if (event.status === "failed") {
      await ctx.db.patch("automationEvents", eventId, {
        status: "queued",
        attempts: 0,
        failedAt: undefined,
        lastError: undefined, // so any error shown afterwards is from this retry
      });
    } else if (event.status !== "queued") {
      fail("CONFLICT", `This notification is ${event.status}`);
    }
    await scheduleDelivery(ctx, event, 0);
  },
});
