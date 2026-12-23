// Demo data so a reviewer can try every flow within minutes.
//
//   1. Sign in to the app once (this creates your user).
//   2. npm run seed           (npx convex run seed:run)
//   3. npm run seed:admin     (npx convex run seed:makeAdmin), when you want the admin page
//
// With exactly one real user in the database, the seed picks that user
// automatically; otherwise pass {"yourEmail": "..."}. That user gets demo
// listings, an incoming request, a pending request of their own, an overdue
// loan (for the reminder workflow). Your role stays as it is; `seed:makeAdmin`
// (npm run seed:admin) makes you an admin when you want the admin page.
//
// Internal: runnable only from the CLI with deployment credentials, so
// granting admin in makeAdmin is as safe as `users:setRole`. One mutation is one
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
    const match = realUsers.find((u) => u.email.toLowerCase() === yourEmail.toLowerCase());
    if (!match) {
      const known = realUsers.map((u) => u.email).join(", ") || "none yet";
      throw new Error(`No signed-in user with email ${yourEmail}. Users so far: ${known}. Sign in once first.`);
    }
    return match;
  }
  if (realUsers.length === 0) throw new Error("No users yet. Sign in to the app once, then run the seed again.");
  if (realUsers.length > 1) {
    // Internal, CLI only: whoever sees this already has deployment access.
    const emails = realUsers.map((u) => u.email).join(", ");
    throw new Error(
      `Found ${realUsers.length} users (${emails}). Say which one is you by adding ` +
        `'{"yourEmail":"<one of them>"}' to the command, for example ` +
        `npx convex run seed:run '{"yourEmail":"<one of them>"}'`,
    );
  }
  return realUsers[0];
}

/**
 * The real user the seed ran for: the one borrowing Bob's ladder. Lets
 * `makeAdmin` pick the right person after a second account has signed up.
 */
async function findSeededUser(ctx: MutationCtx): Promise<Doc<"users"> | null> {
  const bob = await ctx.db
    .query("users")
    .withIndex("by_token", (q) => q.eq("tokenIdentifier", "seed|bob"))
    .unique();
  if (!bob) return null;
  const loans = await ctx.db
    .query("loans")
    .withIndex("by_lender", (q) => q.eq("lenderId", bob._id))
    .take(50);
  for (const loan of loans) {
    const borrower = await ctx.db.get("users", loan.borrowerId);
    if (borrower && !isDemoUser(borrower)) return borrower;
  }
  return null;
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
    await addTool(ctx, alice, {
      name: "Stand mixer",
      category: "kitchen",
      condition: "good",
      description: "5 L bowl, dough hook and whisk. Heavy, best picked up by car.",
    });
    await addTool(ctx, bob, {
      name: "Camping tent",
      category: "camping",
      condition: "fair",
      description: "Sleeps four. Poles and pegs complete, one small patch.",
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

    // Your role is left alone: try everything as a regular user first, then
    // `npm run seed:admin` for the admin page.
    return { seededFor: you.name, role: you.role };
  },
});

/**
 * Makes you an admin, so you can try the admin page after the regular flows.
 * Picks you the same way as `run`. Internal: runnable only from the CLI with
 * deployment credentials, as safe as `users:setRole`.
 */
export const makeAdmin = internalMutation({
  args: { yourEmail: v.optional(v.string()) },
  handler: async (ctx, { yourEmail }) => {
    const you = yourEmail ? await findYou(ctx, yourEmail) : ((await findSeededUser(ctx)) ?? (await findYou(ctx)));
    await ctx.db.patch("users", you._id, { role: "admin" });
    return { user: you.name, role: "admin" };
  },
});

/**
 * Clears the demo so `npm run seed` can run again: every tool, request, loan
 * and automation record, and the demo neighbors. Real accounts stay (their
 * owners may be signed in) and go back to the regular role. Internal: CLI only.
 */
export const reset = internalMutation({
  args: {},
  handler: async (ctx) => {
    const tables = ["borrowRequests", "loans", "tools", "automationEvents", "automationFailures", "usedTokenIds"] as const;
    let removed = 0;
    for (const table of tables) {
      for await (const doc of ctx.db.query(table)) {
        await ctx.db.delete(table, doc._id);
        removed++;
      }
    }
    let accounts = 0;
    for await (const user of ctx.db.query("users")) {
      if (isDemoUser(user)) {
        await ctx.db.delete("users", user._id);
        removed++;
      } else {
        if (user.role !== "user") await ctx.db.patch("users", user._id, { role: "user" });
        accounts++;
      }
    }
    return { removed, accountsKept: accounts, next: "npm run seed" };
  },
});
