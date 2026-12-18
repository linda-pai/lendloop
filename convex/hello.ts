// Phase 0 smoke tests. Removed once the real functions exist.
import { v } from "convex/values";
import { action, query } from "./_generated/server";

/** Next.js -> Convex and Clerk -> Convex: returns the Clerk user id, or null. */
export const whoami = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    return identity ? { subject: identity.subject } : null;
  },
});

/** Convex -> n8n: POSTs to an n8n webhook. Run with `npx convex run hello:pingN8n`. */
export const pingN8n = action({
  args: { path: v.optional(v.string()) },
  handler: async (_ctx, { path = "/webhook-test/hello" }) => {
    const base = process.env.N8N_WEBHOOK_BASE_URL;
    if (!base) throw new Error("N8N_WEBHOOK_BASE_URL is not set");
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ msg: "hello from convex", at: Date.now() }),
    });
    return { status: res.status, body: await res.text() };
  },
});
