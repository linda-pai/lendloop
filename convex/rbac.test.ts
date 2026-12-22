// Role-based access control, enforced in Convex functions.
//
// Each test signs in as a specific person and tries something they should or
// should not be allowed to do. Expected refusals must carry the right code:
// UNAUTHENTICATED (signed out), FORBIDDEN (known record, wrong role or side)
// or NOT_FOUND (a private record the caller is not part of, so ids cannot be
// probed).
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";

// Fake timers keep scheduled deliveries to n8n from running during tests.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

type Name = "Alice" | "Bob" | "Carol" | "Admin";

/**
 * Alice lends a drill. Bob borrows. Carol is an unrelated neighbor. Admin is
 * an admin who is not part of any request.
 */
async function setup() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const user = (name: Name, role: "user" | "admin" = "user") =>
      ctx.db.insert("users", {
        tokenIdentifier: `test|${name}`,
        name,
        email: `${name.toLowerCase()}@example.com`,
        role,
        isTrustedLender: false,
      });
    const alice = await user("Alice");
    const bob = await user("Bob");
    const carol = await user("Carol");
    const admin = await user("Admin", "admin");
    const drill = await ctx.db.insert("tools", {
      ownerId: alice,
      name: "Cordless drill",
      category: "power_tools",
      condition: "good",
      description: "18V with two batteries",
      status: "active",
    });
    return { alice, bob, carol, admin, drill };
  });
  const as = (name: Name) => t.withIdentity({ tokenIdentifier: `test|${name}`, subject: name, name });
  return { t, as, ...ids };
}

/** Bob asks to borrow Alice's drill. */
async function withPendingRequest() {
  const s = await setup();
  const requestId = await s.as("Bob").mutation(api.requests.create, {
    toolId: s.drill,
    startDate: day(1),
    endDate: day(3),
  });
  return { ...s, requestId };
}

/** Alice approved Bob's request, so there is an active loan. */
async function withActiveLoan() {
  const s = await withPendingRequest();
  const loanId = await s.as("Alice").mutation(api.requests.approve, { requestId: s.requestId });
  return { ...s, loanId };
}

async function expectCode(promise: Promise<unknown>, code: string) {
  const error = await promise.then(
    () => null,
    (err: unknown) => err,
  );
  expect(error, `expected ${code}, but the call succeeded`).toBeInstanceOf(ConvexError);
  expect((error as ConvexError<{ code: string }>).data.code).toBe(code);
}

const newTool = {
  name: "Ladder",
  category: "ladders",
  condition: "fair",
  description: "",
} as const;

describe("signed-out visitors", () => {
  test("see only the name and category of each tool", async () => {
    const { t } = await setup();
    const tools = await t.query(api.tools.listPublic, {});
    expect(tools).toHaveLength(1);
    expect(Object.keys(tools[0]).sort()).toEqual(["category", "name"]);
  });

  test("cannot read the full tool list", async () => {
    const { t } = await setup();
    await expectCode(t.query(api.tools.list, {}), "UNAUTHENTICATED");
  });

  test("cannot list a tool or request one", async () => {
    const { t, drill } = await setup();
    await expectCode(t.mutation(api.tools.create, newTool), "UNAUTHENTICATED");
    await expectCode(
      t.mutation(api.requests.create, { toolId: drill, startDate: day(1), endDate: day(2) }),
      "UNAUTHENTICATED",
    );
  });

  test("get null from users.me, not an error", async () => {
    const { t } = await setup();
    expect(await t.query(api.users.me, {})).toBeNull();
  });
});

describe("signed-in but unregistered users", () => {
  test("cannot use the app until users.store registers them", async () => {
    const { t } = await setup();
    const stranger = t.withIdentity({ tokenIdentifier: "test|Stranger", name: "Stranger", email: "stranger@example.com" });
    await expectCode(stranger.query(api.tools.list, {}), "USER_NOT_REGISTERED");
    await stranger.mutation(api.users.store, {});
    await expect(stranger.query(api.tools.list, {})).resolves.toHaveLength(1);
  });

  test("always register as a regular user", async () => {
    const { t } = await setup();
    const stranger = t.withIdentity({ tokenIdentifier: "test|Stranger", name: "Stranger", email: "stranger@example.com" });
    await stranger.mutation(api.users.store, {});
    expect((await stranger.query(api.users.me, {}))?.role).toBe("user");
  });

  test("cannot register without an email, since notifications need one", async () => {
    const { t } = await setup();
    const noEmail = t.withIdentity({ tokenIdentifier: "test|NoEmail", name: "No Email" });
    await expectCode(noEmail.mutation(api.users.store, {}), "INVALID_INPUT");
    await expectCode(noEmail.query(api.tools.list, {}), "USER_NOT_REGISTERED");
  });
});

describe("listings: users manage only their own", () => {
  test("the owner can edit and delete their tool", async () => {
    const { as, drill } = await setup();
    await as("Alice").mutation(api.tools.update, { toolId: drill, ...newTool, name: "Drill" });
    await as("Alice").mutation(api.tools.remove, { toolId: drill });
    expect(await as("Alice").query(api.tools.myListings, {})).toHaveLength(0);
  });

  test("another user cannot edit or delete it", async () => {
    const { as, drill } = await setup();
    await expectCode(as("Bob").mutation(api.tools.update, { toolId: drill, ...newTool }), "FORBIDDEN");
    await expectCode(as("Bob").mutation(api.tools.remove, { toolId: drill }), "FORBIDDEN");
  });

  test("an admin cannot edit it either: being an admin is not ownership", async () => {
    const { as, drill } = await setup();
    await expectCode(as("Admin").mutation(api.tools.update, { toolId: drill, ...newTool }), "FORBIDDEN");
    await expectCode(as("Admin").mutation(api.tools.remove, { toolId: drill }), "FORBIDDEN");
  });

  test("nobody can borrow their own tool", async () => {
    const { as, drill } = await setup();
    await expectCode(
      as("Alice").mutation(api.requests.create, { toolId: drill, startDate: day(1), endDate: day(2) }),
      "INVALID_INPUT",
    );
  });
});

describe("requests: only the right side can act", () => {
  test("only the owner can approve or decline", async () => {
    const { as, requestId } = await withPendingRequest();
    await expectCode(as("Bob").mutation(api.requests.approve, { requestId }), "FORBIDDEN");
    await expectCode(as("Bob").mutation(api.requests.decline, { requestId }), "FORBIDDEN");
    await as("Alice").mutation(api.requests.decline, { requestId });
  });

  test("only the borrower can cancel", async () => {
    const { as, requestId } = await withPendingRequest();
    await expectCode(as("Alice").mutation(api.requests.cancel, { requestId }), "FORBIDDEN");
    await as("Bob").mutation(api.requests.cancel, { requestId });
  });

  test("outsiders get NOT_FOUND, so they cannot tell the request exists", async () => {
    const { as, requestId } = await withPendingRequest();
    for (const outsider of ["Carol", "Admin"] as const) {
      await expectCode(as(outsider).mutation(api.requests.approve, { requestId }), "NOT_FOUND");
      await expectCode(as(outsider).mutation(api.requests.decline, { requestId }), "NOT_FOUND");
      await expectCode(as(outsider).mutation(api.requests.cancel, { requestId }), "NOT_FOUND");
    }
  });

  test("each person sees only their own requests", async () => {
    const { as } = await withPendingRequest();
    expect(await as("Bob").query(api.requests.listMine, {})).toHaveLength(1);
    expect(await as("Alice").query(api.requests.listIncoming, {})).toHaveLength(1);
    expect(await as("Carol").query(api.requests.listMine, {})).toHaveLength(0);
    expect(await as("Carol").query(api.requests.listIncoming, {})).toHaveLength(0);
    expect(await as("Admin").query(api.requests.listIncoming, {})).toHaveLength(0);
  });
});

describe("loans: only the lender marks a tool returned", () => {
  test("the borrower cannot mark it returned", async () => {
    const { as, loanId } = await withActiveLoan();
    await expectCode(as("Bob").mutation(api.loans.markReturned, { loanId }), "FORBIDDEN");
  });

  test("outsiders, admins included, get NOT_FOUND", async () => {
    const { as, loanId } = await withActiveLoan();
    await expectCode(as("Carol").mutation(api.loans.markReturned, { loanId }), "NOT_FOUND");
    await expectCode(as("Admin").mutation(api.loans.markReturned, { loanId }), "NOT_FOUND");
  });

  test("the lender can", async () => {
    const { as, loanId } = await withActiveLoan();
    await as("Alice").mutation(api.loans.markReturned, { loanId });
  });
});

describe("admin functions", () => {
  test("are refused to regular users", async () => {
    const { as, alice, drill } = await withActiveLoan();
    await expectCode(as("Bob").query(api.loans.adminListAll, {}), "FORBIDDEN");
    await expectCode(as("Bob").query(api.users.adminList, {}), "FORBIDDEN");
    await expectCode(as("Bob").query(api.automation.adminOverview, {}), "FORBIDDEN");
    await expectCode(
      as("Bob").mutation(api.users.adminSetTrustedLender, { userId: alice, isTrustedLender: true }),
      "FORBIDDEN",
    );
    await expectCode(as("Bob").mutation(api.tools.adminRemove, { toolId: drill }), "FORBIDDEN");
  });

  test("let an admin see all loans, mark a Trusted Lender and remove any listing", async () => {
    const { as, alice, drill } = await withActiveLoan();
    expect(await as("Admin").query(api.loans.adminListAll, {})).toHaveLength(1);
    await as("Admin").mutation(api.users.adminSetTrustedLender, { userId: alice, isTrustedLender: true });
    expect((await as("Alice").query(api.users.me, {}))?.isTrustedLender).toBe(true);
    await as("Admin").mutation(api.tools.adminRemove, { toolId: drill });
    expect(await as("Carol").query(api.tools.list, {})).toHaveLength(0);
  });

  test("a user cannot make themselves admin: roles change only through an internal function", async () => {
    const { t, as } = await setup();
    // users.setRole is internal: no client can call it. Only the CLI or
    // dashboard (deployment owner) can.
    await t.mutation(internal.users.setRole, { email: "bob@example.com", role: "admin" });
    expect((await as("Bob").query(api.users.me, {}))?.role).toBe("admin");
  });
});

describe("data minimization", () => {
  test("a notification carries only what one email needs", async () => {
    const { t, requestId } = await withPendingRequest();
    const event = await t.run(async (ctx) =>
      ctx.db
        .query("automationEvents")
        .withIndex("by_request", (q) => q.eq("requestId", requestId))
        .unique(),
    );
    const payload = await t.query(internal.automation.deliveryPayload, { eventId: event!._id });
    expect(Object.keys(payload!).sort()).toEqual(
      [
        "actionUrl",
        "endDate",
        "eventKey",
        "otherPartyName",
        "recipientEmail",
        "recipientName",
        "requestStatus",
        "startDate",
        "toolName",
      ].sort(),
    );
    // The owner is emailed; the borrower's email address is not included.
    expect(payload!.recipientEmail).toBe("alice@example.com");
    expect(JSON.stringify(payload)).not.toContain("bob@example.com");
  });

  test("both sides see which emails went out, without addresses or errors", async () => {
    const { t, as, requestId } = await withActiveLoan();
    await t.run(async (ctx) => {
      const event = await ctx.db
        .query("automationEvents")
        .withIndex("by_key", (q) => q.eq("key", `request:${requestId}:approved`))
        .unique();
      await ctx.db.patch("automationEvents", event!._id, { status: "failed", lastError: "SMTP 550 bob@example.com" });
    });
    const [borrowerView] = await as("Bob").query(api.requests.listMine, {});
    const [ownerView] = await as("Alice").query(api.requests.listIncoming, {});
    const approval = (rows: typeof borrowerView.activity) => rows.find((a) => a.requestStatus === "approved")!;
    expect(approval(borrowerView.activity)).toMatchObject({ state: "failed", toViewer: true });
    expect(approval(ownerView.activity)).toMatchObject({ state: "failed", toViewer: false });
    expect(JSON.stringify([borrowerView, ownerView])).not.toMatch(/SMTP|@example\.com/);
  });

  test("email addresses quoted in delivery errors are masked before admins see them", async () => {
    const { t, as, requestId } = await withPendingRequest();
    await t.mutation(internal.automation.completeEvent, {
      key: `request:${requestId}:pending`,
      outcome: "failed",
      error: "550 5.1.1 <alice@example.com>: Recipient address rejected",
    });
    await t.mutation(internal.automation.recordWorkflowFailure, {
      workflow: "LendLoop: request notifications",
      node: "Send email",
      message: "Mailbox full for alice@example.com",
      executionId: "42",
    });
    const overview = await as("Admin").query(api.automation.adminOverview, {});
    const lastError = overview.events.find((e) => e.lastError)?.lastError;
    expect(lastError).toBe("550 5.1.1 <<email>>: Recipient address rejected");
    expect(overview.failures[0].message).toBe("Mailbox full for <email>");
  });

  test("other users' email addresses never appear in what a user can read", async () => {
    const { as } = await withActiveLoan();
    const everything = JSON.stringify([
      await as("Bob").query(api.tools.list, {}),
      await as("Bob").query(api.requests.listMine, {}),
      await as("Alice").query(api.requests.listIncoming, {}),
      await as("Admin").query(api.loans.adminListAll, {}),
      await as("Admin").query(api.users.adminList, {}),
    ]);
    expect(everything).not.toMatch(/@example\.com/);
  });
});
