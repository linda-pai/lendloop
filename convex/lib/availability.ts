import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { rangesOverlap } from "./validation";

type Ctx = QueryCtx | MutationCtx;

async function activeLoans(ctx: Ctx, toolId: Id<"tools">) {
  return await ctx.db
    .query("loans")
    .withIndex("by_tool_and_status", (q) => q.eq("toolId", toolId).eq("status", "active"))
    .take(100);
}

/** True while any approved, not-yet-returned loan exists for the tool. */
export async function isOnLoan(ctx: Ctx, toolId: Id<"tools">): Promise<boolean> {
  const loan = await ctx.db
    .query("loans")
    .withIndex("by_tool_and_status", (q) => q.eq("toolId", toolId).eq("status", "active"))
    .first();
  return loan !== null;
}

/**
 * Approved, not-yet-returned loans of a tool, earliest first. Dates only: who
 * borrowed it stays between lender and borrower. Whether a booking is current,
 * upcoming or overdue depends on "today", which queries must not read
 * (Date.now() would make them uncacheable), so the client decides.
 */
export async function bookings(ctx: Ctx, toolId: Id<"tools">) {
  const loans = await activeLoans(ctx, toolId);
  return loans
    .map((loan) => ({ startDate: loan.startDate, dueDate: loan.dueDate }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/** True if the period overlaps an active loan of the same tool. */
export async function hasOverlappingLoan(
  ctx: Ctx,
  toolId: Id<"tools">,
  startDate: string,
  endDate: string,
): Promise<boolean> {
  const loans = await activeLoans(ctx, toolId);
  return loans.some((loan) => rangesOverlap(startDate, endDate, loan.startDate, loan.dueDate));
}
