// Authorization helpers. Every public query and mutation starts with one of
// these, so access rules live in the backend, not in the UI.
//
// Principles:
// - Identity comes only from ctx.auth (the verified Clerk JWT). Functions never
//   accept a userId or role from the client.
// - Least privilege: owning a tool and being an admin are separate checks.
//   Admins can remove any listing, but they do not get to edit other people's
//   tools or act on their requests.
// - Private records (requests, loans) answer NOT_FOUND to non-participants, so
//   callers cannot probe which ids exist.
import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";

type Ctx = QueryCtx | MutationCtx;

export type AuthErrorCode =
  | "UNAUTHENTICATED"
  | "USER_NOT_REGISTERED"
  | "FORBIDDEN"
  | "NOT_FOUND";

export function fail(code: AuthErrorCode, message?: string): never {
  throw new ConvexError({ code, message: message ?? code });
}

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

/** The caller must own this (non-deleted) tool. Admin does not bypass this. */
export async function requireToolOwner(ctx: Ctx, toolId: Id<"tools">) {
  const user = await requireUser(ctx);
  const tool = await ctx.db.get("tools", toolId);
  if (!tool || tool.status === "deleted") fail("NOT_FOUND");
  if (tool.ownerId !== user._id) fail("FORBIDDEN", "Not your tool");
  return { user, tool };
}

/**
 * The caller must be the borrower or the tool owner on this request.
 * Returns which side they are on; the caller decides what that side may do
 * (owner approves or declines, borrower cancels).
 */
export async function requireRequestParty(
  ctx: Ctx,
  requestId: Id<"borrowRequests">,
) {
  const user = await requireUser(ctx);
  const request = await ctx.db.get("borrowRequests", requestId);
  if (!request) fail("NOT_FOUND");
  if (request.ownerId === user._id) return { user, request, side: "owner" as const };
  if (request.borrowerId === user._id) return { user, request, side: "borrower" as const };
  fail("NOT_FOUND");
}

/** The caller must be the lender or the borrower on this loan. */
export async function requireLoanParty(ctx: Ctx, loanId: Id<"loans">) {
  const user = await requireUser(ctx);
  const loan = await ctx.db.get("loans", loanId);
  if (!loan) fail("NOT_FOUND");
  if (loan.lenderId === user._id) return { user, loan, side: "lender" as const };
  if (loan.borrowerId === user._id) return { user, loan, side: "borrower" as const };
  fail("NOT_FOUND");
}
