import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  automationKind,
  automationStatus,
  isoDate,
  loanStatus,
  requestStatus,
  role,
  toolCategory,
  toolCondition,
  toolStatus,
} from "./lib/validators";

export default defineSchema({
  users: defineTable({
    // issuer + subject from the Clerk JWT; stable across sessions.
    tokenIdentifier: v.string(),
    name: v.string(),
    // Required: every notification goes to it, and without one the core flow
    // (being told someone wants your tool, or that a loan is overdue) breaks.
    // Never returned by any query a user or admin can call.
    email: v.string(),
    // Never settable from the client. Changed only by internal/admin functions.
    role,
    isTrustedLender: v.boolean(),
  }).index("by_token", ["tokenIdentifier"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: toolCategory,
    condition: toolCondition,
    description: v.string(),
    status: toolStatus,
    deletedAt: v.optional(v.number()),
    deletedBy: v.optional(v.id("users")),
  })
    .index("by_status_and_category", ["status", "category"])
    .index("by_owner_and_status", ["ownerId", "status"]),

  // A request is an intent; it becomes a loan only when the owner approves.
  borrowRequests: defineTable({
    toolId: v.id("tools"),
    borrowerId: v.id("users"),
    // Denormalized from the tool so "Incoming requests" and the authorization
    // check need no extra read.
    ownerId: v.id("users"),
    startDate: isoDate,
    endDate: isoDate,
    status: requestStatus,
    decidedAt: v.optional(v.number()),
  })
    .index("by_borrower", ["borrowerId"])
    .index("by_owner_and_status", ["ownerId", "status"])
    .index("by_tool_and_status", ["toolId", "status"]),

  // A loan is the fact that a tool is (or was) lent out.
  loans: defineTable({
    requestId: v.id("borrowRequests"),
    toolId: v.id("tools"),
    borrowerId: v.id("users"),
    lenderId: v.id("users"),
    startDate: isoDate,
    dueDate: isoDate,
    status: loanStatus,
    returnedAt: v.optional(v.number()),
  })
    .index("by_request", ["requestId"])
    .index("by_tool_and_status", ["toolId", "status"])
    .index("by_borrower", ["borrowerId"])
    .index("by_lender", ["lenderId"])
    // Overdue lookup: status = "active" and dueDate < today, as an index range.
    .index("by_status_and_dueDate", ["status", "dueDate"]),

  // One row per logical notification. `key` is the idempotency key:
  //   request:<requestId>:<status>   one notification per status change
  //   reminder:<loanId>:<YYYY-MM-DD> at most one reminder per loan per day
  // Retries and replays find the existing row instead of creating a new one.
  automationEvents: defineTable({
    kind: automationKind,
    key: v.string(),
    status: automationStatus,
    requestId: v.optional(v.id("borrowRequests")),
    requestStatus: v.optional(requestStatus),
    loanId: v.optional(v.id("loans")),
    recipientId: v.optional(v.id("users")),
    attempts: v.number(),
    lastError: v.optional(v.string()),
    claimedAt: v.optional(v.number()),
    sentAt: v.optional(v.number()),
    failedAt: v.optional(v.number()),
    // Shown to admins: when delivery was last tried and when it runs next.
    lastAttemptAt: v.optional(v.number()),
    nextAttemptAt: v.optional(v.number()),
    // The pending delivery job, so a manual retry can replace it.
    deliveryJobId: v.optional(v.id("_scheduled_functions")),
  })
    .index("by_key", ["key"])
    .index("by_status", ["status"])
    .index("by_request", ["requestId"])
    .index("by_loan", ["loanId"]),

  // Reported by the n8n error workflow, shown on the admin page.
  automationFailures: defineTable({
    workflow: v.string(),
    node: v.string(),
    message: v.string(),
    executionId: v.string(),
  }),

  // JWT ids already accepted from n8n, kept until the token expires, so no
  // call runs twice: a repeat gets the stored answer or a 401 (see http.ts).
  usedTokenIds: defineTable({
    jti: v.string(),
    expiresAt: v.number(),
    // The answer given to this token, for endpoints where repeating a call
    // must return the same answer instead of acting twice (see http.ts).
    response: v.optional(v.object({ status: v.number(), body: v.string() })),
  })
    .index("by_jti", ["jti"])
    .index("by_expiresAt", ["expiresAt"]),
});
