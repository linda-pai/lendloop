import { v } from "convex/values";
import { assertLoanParty } from "./lib/auth";
import { fail } from "./lib/errors";
import { adminQuery, userMutation } from "./lib/functions";

/** Lender marks the tool as back. Works even if the listing was since removed. */
export const markReturned = userMutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const { loan, side } = await assertLoanParty(ctx, ctx.user, loanId);
    if (side !== "lender") fail("FORBIDDEN", "Only the lender can mark a loan returned");
    if (loan.status !== "active") fail("CONFLICT", "This loan is already returned");
    await ctx.db.patch("loans", loanId, { status: "returned", returnedAt: Date.now() });
  },
});

/** Admin: every loan, newest first. Names only, no contact details. */
export const adminListAll = adminQuery({
  args: {},
  handler: async (ctx) => {
    const loans = await ctx.db.query("loans").order("desc").take(200);
    return await Promise.all(
      loans.map(async (loan) => {
        const [tool, borrower, lender] = await Promise.all([
          ctx.db.get("tools", loan.toolId),
          ctx.db.get("users", loan.borrowerId),
          ctx.db.get("users", loan.lenderId),
        ]);
        return {
          _id: loan._id,
          toolName: tool?.name ?? "Deleted tool",
          borrowerName: borrower?.name ?? "Unknown",
          lenderName: lender?.name ?? "Unknown",
          startDate: loan.startDate,
          dueDate: loan.dueDate,
          status: loan.status,
          returnedAt: loan.returnedAt ?? null,
        };
      }),
    );
  },
});
