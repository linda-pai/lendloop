import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";

/** The automation event with this idempotency key, if any. */
export async function findEventByKey(ctx: QueryCtx | MutationCtx, key: string) {
  return await ctx.db
    .query("automationEvents")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
}

/**
 * Queues a notification about a request's new status (transactional outbox).
 * Runs inside the caller's mutation: if the mutation fails, nothing is queued;
 * if it commits, delivery is guaranteed to be attempted.
 */
export async function enqueueRequestNotification(
  ctx: MutationCtx,
  requestId: Id<"borrowRequests">,
  requestStatus: Doc<"borrowRequests">["status"],
  recipientId: Id<"users">,
) {
  const key = `request:${requestId}:${requestStatus}`;
  if (await findEventByKey(ctx, key)) return; // already queued for this change
  const eventId = await ctx.db.insert("automationEvents", {
    kind: "request_notification",
    key,
    status: "queued",
    requestId,
    requestStatus,
    recipientId,
    attempts: 0,
  });
  await ctx.scheduler.runAfter(0, internal.automation.deliver, { eventId });
}
