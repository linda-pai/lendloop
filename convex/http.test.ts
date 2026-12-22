// The n8n endpoints, called the way n8n calls them: a signed token per call.
// Covers what the end-to-end security check cannot set up on its own: a
// retry after a lost response, on a real event.
import { convexTest } from "convex-test";
import { SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import schema from "./schema";
import { modules } from "./test.setup";

const SECRET = "test-inbound-secret-0123456789abcdef0123456789abcdef";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("N8N_INBOUND_SECRET", SECRET);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const sign = (claims: Record<string, unknown>) =>
  new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer("lendloop-n8n")
    .setAudience("lendloop-convex")
    .setIssuedAt()
    .setExpirationTime("300s")
    .setJti(crypto.randomUUID())
    .sign(new TextEncoder().encode(SECRET));

/** A queued notification, as a new request leaves it. */
async function setup() {
  const t = convexTest(schema, modules);
  const key = await t.run(async (ctx) => {
    const owner = await ctx.db.insert("users", {
      tokenIdentifier: "test|Alice",
      name: "Alice",
      email: "alice@example.com",
      role: "user",
      isTrustedLender: false,
    });
    const borrower = await ctx.db.insert("users", {
      tokenIdentifier: "test|Bob",
      name: "Bob",
      email: "bob@example.com",
      role: "user",
      isTrustedLender: false,
    });
    const toolId = await ctx.db.insert("tools", {
      ownerId: owner,
      name: "Drill",
      category: "power_tools",
      condition: "good",
      description: "",
      status: "active",
    });
    const requestId = await ctx.db.insert("borrowRequests", {
      toolId,
      borrowerId: borrower,
      ownerId: owner,
      startDate: "2026-12-28",
      endDate: "2026-12-30",
      status: "pending",
    });
    const key = `request:${requestId}:pending`;
    await ctx.db.insert("automationEvents", {
      kind: "request_notification",
      key,
      status: "queued",
      requestId,
      requestStatus: "pending",
      recipientId: owner,
      attempts: 0,
    });
    return key;
  });
  return { t, key };
}

const post = (t: ReturnType<typeof convexTest>, path: string, token: string) =>
  t.fetch(path, { method: "POST", headers: { Authorization: `Bearer ${token}` } });

describe("repeated calls from n8n", () => {
  test("a retried claim gets the first answer again, so a lost response cannot block the email", async () => {
    const { t, key } = await setup();
    const token = await sign({ purpose: "event.claim", eventKey: key });

    const first = await post(t, "/automation/events/claim", token);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ claimed: true, reason: null });

    // Same token again, as n8n's node retry sends it: same answer, not "already claimed".
    const retry = await post(t, "/automation/events/claim", token);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ claimed: true, reason: null });
  });

  test("a new token for the same event still cannot claim it twice", async () => {
    const { t, key } = await setup();
    await post(t, "/automation/events/claim", await sign({ purpose: "event.claim", eventKey: key }));
    const second = await post(t, "/automation/events/claim", await sign({ purpose: "event.claim", eventKey: key }));
    expect(await second.json()).toEqual({ claimed: false, reason: "claimed" });
  });

  test("the overdue list is never answered twice, since its answer holds email addresses", async () => {
    const { t } = await setup();
    const today = new Date().toISOString().slice(0, 10);
    const token = await sign({ purpose: "overdue.list", today });
    expect((await post(t, "/automation/overdue-loans", token)).status).toBe(200);
    const replay = await post(t, "/automation/overdue-loans", token);
    expect(replay.status).toBe(401);
    expect(await replay.text()).not.toContain("@");
  });
});
