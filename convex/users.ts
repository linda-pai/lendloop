import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { fail, getCurrentUser } from "./lib/auth";
import { role } from "./lib/validators";

/**
 * Creates or refreshes the caller's user record from their verified Clerk
 * identity. Called by the client right after sign-in.
 * New users always start as role "user"; nothing here accepts a role.
 */
export const store = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) fail("UNAUTHENTICATED");

    const name = identity.name ?? identity.nickname ?? "Neighbor";
    const email = identity.email;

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

/** The caller's own profile: only what the UI needs. */
export const me = query({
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
      if (user.email?.toLowerCase() === email.toLowerCase()) matches.push(user);
    }
    if (matches.length === 0) throw new Error(`No user with email ${email}. Sign in once first.`);
    if (matches.length > 1) throw new Error(`Several users share ${email}; refusing to guess.`);
    await ctx.db.patch("users", matches[0]._id, { role });
    return { userId: matches[0]._id, role };
  },
});
