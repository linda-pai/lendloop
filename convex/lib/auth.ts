// Authorization helpers.
//
// Who the caller is (signed in? admin?) is enforced by the function wrappers in
// ./functions.ts, which call requireUser / requireAdmin. Whether the caller may
// act on a particular record depends on the arguments, so each function calls
// one of the assert* helpers below with the user the wrapper gave it.
//
// Principles:
// - Identity comes only from ctx.auth (the verified Clerk JWT). Functions never
//   accept a userId or role from the client.
// - Least privilege: owning a tool and being an admin are separate checks.
//   Admins can remove any listing, but they do not get to edit other people's
//   tools or act on their requests.
// - Private records (requests, loans) answer NOT_FOUND to non-participants, so
//   callers cannot probe which ids exist.
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { fail } from "./errors";

type Ctx = QueryCtx | MutationCtx;

async function findUserByToken(ctx: Ctx, tokenIdentifier: string) {
  return await ctx.db
    .query("users")
    .withIndex("by_token", (q) => q.eq("tokenIdentifier", tokenIdentifier))
    .unique();
}

/** The signed-in user's record, or null when signed out or not stored yet. */
export async function getCurrentUser(ctx: Ctx): Promise<Doc<"users"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) return null;
  return await findUserByToken(ctx, identity.tokenIdentifier);
}

/** The signed-in user's record. Throws if signed out or not registered. */
export async function requireUser(ctx: Ctx): Promise<Doc<"users">> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) fail("UNAUTHENTICATED");
  const user = await findUserByToken(ctx, identity.tokenIdentifier);
  if (!user) fail("USER_NOT_REGISTERED");
  return user;
}

export async function requireAdmin(ctx: Ctx): Promise<Doc<"users">> {
  const user = await requireUser(ctx);
  if (user.role !== "admin") fail("FORBIDDEN", "Admin only");
  return user;
}

/** The user must own this (non-deleted) tool. Admin does not bypass this. */
export async function assertToolOwner(ctx: Ctx, user: Doc<"users">, toolId: Id<"tools">) {
  const tool = await ctx.db.get("tools", toolId);
  if (!tool || tool.status === "deleted") fail("NOT_FOUND");
  if (tool.ownerId !== user._id) fail("FORBIDDEN", "Not your tool");
  return tool;
}

/**
 * The user must be the borrower or the tool owner on this request.
 * Returns which side they are on; the caller decides what that side may do
 * (owner approves or declines, borrower cancels).
 */
export async function assertRequestParty(
  ctx: Ctx,
  user: Doc<"users">,
  requestId: Id<"borrowRequests">,
) {
  const request = await ctx.db.get("borrowRequests", requestId);
  if (!request) fail("NOT_FOUND");
  if (request.ownerId === user._id) return { request, side: "owner" as const };
  if (request.borrowerId === user._id) return { request, side: "borrower" as const };
  fail("NOT_FOUND");
}

/** The user must be the lender or the borrower on this loan. */
export async function assertLoanParty(ctx: Ctx, user: Doc<"users">, loanId: Id<"loans">) {
  const loan = await ctx.db.get("loans", loanId);
  if (!loan) fail("NOT_FOUND");
  if (loan.lenderId === user._id) return { loan, side: "lender" as const };
  if (loan.borrowerId === user._id) return { loan, side: "borrower" as const };
  fail("NOT_FOUND");
}
