// Demo data so a reviewer can try every flow within minutes.
//
//   1. Sign in to the app once (this creates your user).
//   2. npx convex run seed:run
//
// With exactly one real user in the database, the seed picks that user
// automatically; otherwise pass {"yourEmail": "..."}. That user gets demo
// listings, an incoming request, a pending request of their own, an overdue
// loan (for the reminder workflow), and the admin role.
//
// Internal: runnable only from the CLI with deployment credentials, so
// granting admin here is as safe as `users:setRole`. One mutation is one
// transaction: if anything fails, nothing is written.
//
// Demo neighbors use example.com addresses and "seed|" token identifiers,
// which can never match a real Clerk sign-in.
import { v } from "convex/values";
import { internalMutation, type MutationCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { addDays, utcDateString } from "./lib/validation";

type NewTool = Pick<Doc<"tools">, "name" | "category" | "condition" | "description">;

async function addUser(ctx: MutationCtx, key: string, name: string, isTrustedLender: boolean) {
  return await ctx.db.insert("users", {
    tokenIdentifier: `seed|${key}`,
    name,
    email: `${key}@example.com`,
    role: "user",
    isTrustedLender,
  });
}

async function addTool(ctx: MutationCtx, ownerId: Id<"users">, tool: NewTool) {
  return await ctx.db.insert("tools", { ownerId, ...tool, status: "active" });
}

async function addLoan(
  ctx: MutationCtx,
  toolId: Id<"tools">,
  lenderId: Id<"users">,
  borrowerId: Id<"users">,
  startDate: string,
  dueDate: string,
  returned: boolean,
) {
  const requestId = await ctx.db.insert("borrowRequests", {
    toolId,
    borrowerId,
    ownerId: lenderId,
    startDate,
    endDate: dueDate,
    status: "approved",
    decidedAt: Date.now(),
  });
  return await ctx.db.insert("loans", {
    requestId,
    toolId,
    borrowerId,
    lenderId,
    startDate,
    dueDate,
    status: returned ? "returned" : "active",
    returnedAt: returned ? Date.now() : undefined,
  });
}

const isDemoUser = (user: Doc<"users">) => user.tokenIdentifier.startsWith("seed|");

/** The real (signed-in) user to attach demo data to. */
async function findYou(ctx: MutationCtx, yourEmail?: string): Promise<Doc<"users">> {
  const realUsers: Doc<"users">[] = [];
  for await (const user of ctx.db.query("users")) {
    if (!isDemoUser(user)) realUsers.push(user);
  }
  if (yourEmail) {
    const match = realUsers.find((u) => u.email?.toLowerCase() === yourEmail.toLowerCase());
    if (!match) throw new Error(`No signed-in user with email ${yourEmail}. Sign in once first.`);
    return match;
  }
  if (realUsers.length === 0) throw new Error("No users yet. Sign in to the app once, then run the seed again.");
  if (realUsers.length > 1) {
    throw new Error(
      `Found ${realUsers.length} users. Say which one is you: npx convex run seed:run '{"yourEmail":"you@example.com"}'`,
    );
  }
  return realUsers[0];
}

export const run = internalMutation({
  args: { yourEmail: v.optional(v.string()) },
  handler: async (ctx, { yourEmail }) => {
    const already = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", "seed|alice"))
      .unique();
    if (already) throw new Error("Seed data already exists.");

    const you = await findYou(ctx, yourEmail);
    const today = utcDateString(Date.now());
    const alice = await addUser(ctx, "alice", "Alice Chen", true);
    const bob = await addUser(ctx, "bob", "Bob Lin", false);

    const drill = await addTool(ctx, alice, {
      name: "Cordless drill",
      category: "power_tools",
      condition: "good",
      description: "18V with two batteries and a bit set.",
    });
    const washer = await addTool(ctx, alice, {
      name: "Pressure washer",
      category: "cleaning",
      condition: "fair",
      description: "Great for decks and bikes. Hose included.",
    });
    const ladder = await addTool(ctx, bob, {
      name: "Extension ladder",
      category: "ladders",
      condition: "good",
      description: "Extends to 6 m. Needs a car to move.",
    });
    await addTool(ctx, bob, {
      name: "Hedge trimmer",
      category: "garden",
      condition: "worn",
      description: "Works fine, blade could use sharpening.",
    });
    await addTool(ctx, bob, {
      name: "Socket set",
      category: "hand_tools",
      condition: "new",
      description: "Metric and imperial, 94 pieces.",
    });

    // History between the two neighbors.
    await addLoan(ctx, washer, alice, bob, addDays(today, -20), addDays(today, -18), true);

    const saw = await addTool(ctx, you._id, {
      name: "Circular saw",
      category: "power_tools",
      condition: "good",
      description: "7-1/4 inch blade. Safety glasses included.",
    });
    await addTool(ctx, you._id, {
      name: "Wheelbarrow",
      category: "garden",
      condition: "fair",
      description: "Single wheel, holds about 80 L.",
    });

    // Incoming: Alice wants your saw.
    await ctx.db.insert("borrowRequests", {
      toolId: saw,
      borrowerId: alice,
      ownerId: you._id,
      startDate: addDays(today, 3),
      endDate: addDays(today, 5),
      status: "pending",
    });
    // Yours: you asked for Alice's drill.
    await ctx.db.insert("borrowRequests", {
      toolId: drill,
      borrowerId: you._id,
      ownerId: alice,
      startDate: addDays(today, 7),
      endDate: addDays(today, 9),
      status: "pending",
    });
    // Overdue: you still have Bob's ladder, due three days ago.
    await addLoan(ctx, ladder, bob, you._id, addDays(today, -10), addDays(today, -3), false);

    // So the reviewer can try the admin page right away.
    await ctx.db.patch("users", you._id, { role: "admin" });

    return { seededFor: you.name, role: "admin" };
  },
});
