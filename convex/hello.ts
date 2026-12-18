// Phase 0 smoke tests. Removed once the real functions exist.
import { v } from "convex/values";
import { env, internalAction, query } from "./_generated/server";

/**
 * Next.js -> Convex and Clerk -> Convex. Also reports which profile claims the
 * Clerk token carries (presence only, never the values), so we can confirm
 * `email` reaches Convex before relying on it.
 */
export const whoami = query({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    return {
      subject: identity.subject,
      claims: { email: Boolean(identity.email), name: Boolean(identity.name) },
    };
  },
});

/**
 * Convex -> n8n: POSTs to an n8n webhook. Internal, so no client can use it to
 * make the backend send requests. Run from the CLI: `npx convex run hello:pingN8n`.
 */
export const pingN8n = internalAction({
  args: { path: v.optional(v.string()) },
  handler: async (_ctx, { path = "/webhook-test/hello" }) => {
    const base = env.N8N_WEBHOOK_BASE_URL;
    if (!base) throw new Error("N8N_WEBHOOK_BASE_URL is not set");
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ msg: "hello from convex", at: Date.now() }),
    });
    return { status: res.status, body: await res.text() };
  },
});
