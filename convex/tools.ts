import { v } from "convex/values";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { assertToolOwner } from "./lib/auth";
import { bookings, isOnLoan } from "./lib/availability";
import { fail } from "./lib/errors";
import { adminMutation, publicQuery, userMutation, userQuery } from "./lib/functions";
import { enqueueRequestNotification } from "./lib/outbox";
import { cleanText } from "./lib/validation";
import { toolCategory, toolCondition } from "./lib/validators";

const LIST_LIMIT = 200;

async function activeTools(ctx: QueryCtx, category?: Doc<"tools">["category"]) {
  if (category) {
    return await ctx.db
      .query("tools")
      .withIndex("by_status_and_category", (q) =>
        q.eq("status", "active").eq("category", category),
      )
      .order("desc")
      .take(LIST_LIMIT);
  }
  return await ctx.db
    .query("tools")
    .withIndex("by_status_and_category", (q) => q.eq("status", "active"))
    .order("desc")
    .take(LIST_LIMIT);
}

/**
 * Landing page list. Public by design: the brief asks for a read-only list for
 * signed-out visitors. Explicit projection: name and category only, so owner
 * details or ids can never leak through a later schema change.
 */
export const listPublic = publicQuery({
  args: { category: v.optional(toolCategory) },
  handler: async (ctx, { category }) => {
    const tools = await activeTools(ctx, category);
    return tools.map((tool) => ({ name: tool.name, category: tool.category }));
  },
});

/** All listed tools with availability, for signed-in users. */
export const list = userQuery({
  args: { category: v.optional(toolCategory) },
  handler: async (ctx, { category }) => {
    const tools = await activeTools(ctx, category);
    return await Promise.all(
      tools.map(async (tool) => {
        const [owner, pending] = await Promise.all([
          ctx.db.get("users", tool.ownerId),
          ctx.db
            .query("borrowRequests")
            .withIndex("by_tool_and_status", (q) => q.eq("toolId", tool._id).eq("status", "pending"))
            .take(100),
        ]);
        return {
          _id: tool._id,
          name: tool.name,
          category: tool.category,
          condition: tool.condition,
          description: tool.description,
          // Display name and badge only; never email.
          owner: {
            name: owner?.name ?? "Unknown",
            isTrustedLender: owner?.isTrustedLender ?? false,
          },
          isMine: tool.ownerId === ctx.user._id,
          // Lets the UI say "already requested" up front instead of after submit.
          requestedByMe: pending.some((r) => r.borrowerId === ctx.user._id),
          bookings: await bookings(ctx, tool._id),
        };
      }),
    );
  },
});

/** "My listings". */
export const myListings = userQuery({
  args: {},
  handler: async (ctx) => {
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner_and_status", (q) => q.eq("ownerId", ctx.user._id).eq("status", "active"))
      .order("desc")
      .take(LIST_LIMIT);
    return await Promise.all(
      tools.map(async (tool) => ({
        _id: tool._id,
        name: tool.name,
        category: tool.category,
        condition: tool.condition,
        description: tool.description,
        bookings: await bookings(ctx, tool._id),
      })),
    );
  },
});

const toolFields = {
  name: v.string(),
  category: toolCategory,
  condition: toolCondition,
  description: v.string(),
};

function cleanToolFields(args: { name: string; description: string }) {
  return {
    name: cleanText(args.name, "Name", { max: 80 }),
    description: cleanText(args.description, "Description", { min: 0, max: 500 }),
  };
}

export const create = userMutation({
  args: toolFields,
  handler: async (ctx, args) => {
    return await ctx.db.insert("tools", {
      ownerId: ctx.user._id,
      ...cleanToolFields(args),
      category: args.category,
      condition: args.condition,
      status: "active",
    });
  },
});

/** Owner only. Admins cannot edit other people's tools (DECISIONS 004). */
export const update = userMutation({
  args: { toolId: v.id("tools"), ...toolFields },
  handler: async (ctx, { toolId, ...args }) => {
    await assertToolOwner(ctx, ctx.user, toolId);
    await ctx.db.patch("tools", toolId, {
      ...cleanToolFields(args),
      category: args.category,
      condition: args.condition,
    });
  },
});

/** Soft delete, then close requests that can no longer be approved. */
async function softDeleteTool(ctx: MutationCtx, toolId: Id<"tools">, byUserId: Id<"users">) {
  const now = Date.now();
  await ctx.db.patch("tools", toolId, { status: "deleted", deletedAt: now, deletedBy: byUserId });
  const pending = await ctx.db
    .query("borrowRequests")
    .withIndex("by_tool_and_status", (q) => q.eq("toolId", toolId).eq("status", "pending"))
    .take(100);
  for (const request of pending) {
    await ctx.db.patch("borrowRequests", request._id, { status: "cancelled", decidedAt: now });
    // The borrower should hear that their request can no longer go ahead.
    await enqueueRequestNotification(ctx, request._id, "cancelled", request.borrowerId);
  }
}

/** Owner deletes their own listing. Blocked while the tool is lent out. */
export const remove = userMutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    await assertToolOwner(ctx, ctx.user, toolId);
    if (await isOnLoan(ctx, toolId)) {
      fail("CONFLICT", "This tool is on loan. Mark it returned before deleting it.");
    }
    await softDeleteTool(ctx, toolId, ctx.user._id);
  },
});

/**
 * Admin removes any listing (moderation). Allowed even while on loan: the loan
 * stays active so the lender can still mark it returned.
 */
export const adminRemove = adminMutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const tool = await ctx.db.get("tools", toolId);
    if (!tool || tool.status === "deleted") fail("NOT_FOUND");
    await softDeleteTool(ctx, toolId, ctx.user._id);
  },
});
