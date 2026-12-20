import { v } from "convex/values";
import type { QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { assertRequestParty } from "./lib/auth";
import { hasOverlappingLoan } from "./lib/availability";
import { fail } from "./lib/errors";
import { userMutation, userQuery } from "./lib/functions";
import { enqueueRequestNotification } from "./lib/outbox";
import { validateLoanRange } from "./lib/validation";
import { isoDate } from "./lib/validators";

const LIST_LIMIT = 200;
const REMINDER_HISTORY = 10;

/**
 * Notifications about one request and its loan, for the two people on it.
 * What, to whom, whether it went out and when. No addresses and no error
 * text: delivery details are for admins (automation.adminOverview).
 */
async function activityFor(
  ctx: QueryCtx,
  request: Doc<"borrowRequests">,
  loan: Doc<"loans"> | null,
  viewerId: Id<"users">,
) {
  const [notifications, reminders] = await Promise.all([
    ctx.db
      .query("automationEvents")
      .withIndex("by_request", (q) => q.eq("requestId", request._id))
      .take(10),
    loan
      ? ctx.db
          .query("automationEvents")
          .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
          .order("desc")
          .take(REMINDER_HISTORY)
      : [],
  ]);
  return [...notifications, ...reminders]
    .map((event) => ({
      _id: event._id,
      kind: event.kind,
      requestStatus: event.requestStatus ?? null,
      toViewer: event.recipientId === viewerId,
      state:
        event.status === "sent"
          ? ("sent" as const)
          : event.status === "failed"
            ? ("failed" as const)
            : ("sending" as const),
      at: event.sentAt ?? event.failedAt ?? event.lastAttemptAt ?? event._creationTime,
    }))
    .sort((a, b) => b.at - a.at);
}

/** Shapes a request for one side of it. Names only, never emails. */
async function describe(ctx: QueryCtx, request: Doc<"borrowRequests">, viewer: "borrower" | "owner") {
  const tool = await ctx.db.get("tools", request.toolId);
  const otherId = viewer === "borrower" ? request.ownerId : request.borrowerId;
  const other = await ctx.db.get("users", otherId);
  const loan = await ctx.db
    .query("loans")
    .withIndex("by_request", (q) => q.eq("requestId", request._id))
    .unique();
  return {
    _id: request._id,
    toolName: tool?.name ?? "Deleted tool",
    toolDeleted: !tool || tool.status === "deleted",
    otherPartyName: other?.name ?? "Unknown",
    startDate: request.startDate,
    endDate: request.endDate,
    status: request.status,
    createdAt: request._creationTime,
    loan: loan
      ? { _id: loan._id, status: loan.status, dueDate: loan.dueDate, returnedAt: loan.returnedAt ?? null }
      : null,
    activity: await activityFor(ctx, request, loan, viewer === "borrower" ? request.borrowerId : request.ownerId),
  };
}

/** Request to borrow a tool for a date range. */
export const create = userMutation({
  args: { toolId: v.id("tools"), startDate: isoDate, endDate: isoDate },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const me = ctx.user;
    const tool = await ctx.db.get("tools", toolId);
    if (!tool || tool.status !== "active") fail("NOT_FOUND");
    if (tool.ownerId === me._id) fail("INVALID_INPUT", "You can't borrow your own tool");
    validateLoanRange(startDate, endDate, Date.now());

    const pending = await ctx.db
      .query("borrowRequests")
      .withIndex("by_tool_and_status", (q) => q.eq("toolId", toolId).eq("status", "pending"))
      .take(100);
    if (pending.some((r) => r.borrowerId === me._id)) {
      fail("CONFLICT", "You already have a pending request for this tool");
    }
    if (await hasOverlappingLoan(ctx, toolId, startDate, endDate)) {
      fail("CONFLICT", "The tool is already lent out for some of those dates");
    }

    const requestId = await ctx.db.insert("borrowRequests", {
      toolId,
      borrowerId: me._id,
      ownerId: tool.ownerId,
      startDate,
      endDate,
      status: "pending",
    });
    await enqueueRequestNotification(ctx, requestId, "pending", tool.ownerId);
    return requestId;
  },
});

/** "My requests": what I asked to borrow. */
export const listMine = userQuery({
  args: {},
  handler: async (ctx) => {
    const me = ctx.user;
    const requests = await ctx.db
      .query("borrowRequests")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
      .order("desc")
      .take(LIST_LIMIT);
    return await Promise.all(requests.map((r) => describe(ctx, r, "borrower")));
  },
});

/** "Incoming requests": requests for my tools, pending first. */
export const listIncoming = userQuery({
  args: {},
  handler: async (ctx) => {
    const me = ctx.user;
    const requests = await ctx.db
      .query("borrowRequests")
      .withIndex("by_owner_and_status", (q) => q.eq("ownerId", me._id))
      .take(LIST_LIMIT);
    requests.sort((a, b) => {
      const pendingFirst = Number(b.status === "pending") - Number(a.status === "pending");
      return pendingFirst || b._creationTime - a._creationTime;
    });
    return await Promise.all(requests.map((r) => describe(ctx, r, "owner")));
  },
});

/** Owner approves: the request becomes a loan, unless the dates now clash. */
export const approve = userMutation({
  args: { requestId: v.id("borrowRequests") },
  handler: async (ctx, { requestId }) => {
    const { request, side } = await assertRequestParty(ctx, ctx.user, requestId);
    if (side !== "owner") fail("FORBIDDEN", "Only the tool owner can approve");
    if (request.status !== "pending") fail("CONFLICT", `This request is already ${request.status}`);

    const tool = await ctx.db.get("tools", request.toolId);
    if (!tool || tool.status !== "active") fail("CONFLICT", "This tool is no longer listed");
    // Re-checked here, inside the transaction: two approvals racing for the
    // same dates cannot both commit.
    if (await hasOverlappingLoan(ctx, request.toolId, request.startDate, request.endDate)) {
      fail("CONFLICT", "Those dates overlap a loan you already approved");
    }

    await ctx.db.patch("borrowRequests", requestId, { status: "approved", decidedAt: Date.now() });
    await enqueueRequestNotification(ctx, requestId, "approved", request.borrowerId);
    return await ctx.db.insert("loans", {
      requestId,
      toolId: request.toolId,
      borrowerId: request.borrowerId,
      lenderId: request.ownerId,
      startDate: request.startDate,
      dueDate: request.endDate,
      status: "active",
    });
  },
});

export const decline = userMutation({
  args: { requestId: v.id("borrowRequests") },
  handler: async (ctx, { requestId }) => {
    const { request, side } = await assertRequestParty(ctx, ctx.user, requestId);
    if (side !== "owner") fail("FORBIDDEN", "Only the tool owner can decline");
    if (request.status !== "pending") fail("CONFLICT", `This request is already ${request.status}`);
    await ctx.db.patch("borrowRequests", requestId, { status: "declined", decidedAt: Date.now() });
    await enqueueRequestNotification(ctx, requestId, "declined", request.borrowerId);
  },
});

export const cancel = userMutation({
  args: { requestId: v.id("borrowRequests") },
  handler: async (ctx, { requestId }) => {
    const { request, side } = await assertRequestParty(ctx, ctx.user, requestId);
    if (side !== "borrower") fail("FORBIDDEN", "Only the borrower can cancel");
    if (request.status !== "pending") fail("CONFLICT", `This request is already ${request.status}`);
    await ctx.db.patch("borrowRequests", requestId, { status: "cancelled", decidedAt: Date.now() });
    await enqueueRequestNotification(ctx, requestId, "cancelled", request.ownerId);
  },
});
