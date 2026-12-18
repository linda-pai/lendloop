import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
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
    // Kept only because notifications need it. Never returned by public queries.
    email: v.optional(v.string()),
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
});
