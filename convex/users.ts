import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { getCurrentUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { adminMutation, adminQuery, identityMutation, publicQuery } from "./lib/functions";
import { role } from "./lib/validators";

/**
 * Creates or refreshes the caller's user record from their verified Clerk
 * identity. Called by the client right after sign-in.
 * New users always start as role "user"; nothing here accepts a role.
 */
export const store = identityMutation({
  args: {},
  handler: async (ctx) => {
    const { identity } = ctx;

    const name = identity.name ?? identity.nickname ?? "Neighbor";
    // Clerk is set up to require an email. If that setting ever changes, fail
    // clearly here instead of creating an account that never gets notified.
    const email = identity.email;
    if (!email) fail("INVALID_INPUT", "LendLoop needs an email address on your account to send notifications.");

    const existing = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
      .unique();

    if (existing) {
      if (existing.name !== name || existing.email !== email) {
        await ctx.db.patch("users", existing._id, { name, email });
      }
      return existing._id;
    }

    return await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      name,
      email,
      role: "user",
      isTrustedLender: false,
    });
  },
});

/**
 * The caller's own profile: only what the UI needs. Public so it can answer
 * null for signed-out visitors instead of throwing; it only ever returns the
 * caller's own record.
 */
export const me = publicQuery({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);
    if (!user) return null;
    return {
      _id: user._id,
      name: user.name,
      role: user.role,
      isTrustedLender: user.isTrustedLender,
    };
  },
});

/**
 * Bootstrap or change a role. Internal: not callable from any client, only
 * from the CLI with deployment credentials:
 *   npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
 * Looks the user up by email, so the user must have signed in once.
 */
export const setRole = internalMutation({
  args: { email: v.string(), role },
  handler: async (ctx, { email, role }) => {
    // Admin bootstrap is rare and the table is small, so a scan is fine here.
    const matches = [];
    for await (const user of ctx.db.query("users")) {
      if (user.email.toLowerCase() === email.toLowerCase()) matches.push(user);
    }
    if (matches.length === 0) throw new Error(`No user with email ${email}. Sign in once first.`);
    if (matches.length > 1) throw new Error(`Several users share ${email}; refusing to guess.`);
    await ctx.db.patch("users", matches[0]._id, { role });
    return { userId: matches[0]._id, role };
  },
});

/** Admin: everyone, for the Trusted Lender toggle. No emails. */
export const adminList = adminQuery({
  args: {},
  handler: async (ctx) => {
    const users = await ctx.db.query("users").order("desc").take(200);
    return users.map((user) => ({
      _id: user._id,
      name: user.name,
      role: user.role,
      isTrustedLender: user.isTrustedLender,
    }));
  },
});

/** Admin marks (or unmarks) a lender as Trusted Lender. */
export const adminSetTrustedLender = adminMutation({
  args: { userId: v.id("users"), isTrustedLender: v.boolean() },
  handler: async (ctx, { userId, isTrustedLender }) => {
    const user = await ctx.db.get("users", userId);
    if (!user) fail("NOT_FOUND");
    await ctx.db.patch("users", userId, { isTrustedLender });
  },
});
