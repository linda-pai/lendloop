#!/usr/bin/env node
// Security checks for the Convex <-> n8n integration.
//
// Every check sends a forged, expired, replayed or misdirected request and
// asserts that it is rejected. A few positive controls prove that the checks
// do not pass just because a service is down.
//
// Usage: npm run test:security   (with `npm run dev` and `npm run n8n:up` running)
//
// The two shared secrets are read from the Convex deployment with
// `npx convex env get` and are never printed. The script refuses to run
// against anything but localhost unless ALLOW_REMOTE=1 is set.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { base64url, SignJWT } from "jose";

const encoder = new TextEncoder();
const nowSeconds = () => Math.floor(Date.now() / 1000);
const todayUtc = () => new Date().toISOString().slice(0, 10);
const testKey = () => `security-test:${crypto.randomUUID()}`;

// ---------------------------------------------------------------------------
// Configuration

function convexEnv(name) {
  try {
    return execFileSync("npx", ["convex", "env", "get", name], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

function convexSiteUrl() {
  if (process.env.CONVEX_SITE_URL) return process.env.CONVEX_SITE_URL;
  try {
    const match = readFileSync(".env.local", "utf8").match(/^NEXT_PUBLIC_CONVEX_SITE_URL=(.+)$/m);
    if (match) return match[1].trim();
  } catch {
    // fall through to the local default
  }
  return "http://127.0.0.1:3211";
}

const trim = (url) => url.replace(/\/$/, "");
const CONVEX = trim(convexSiteUrl());
const N8N = trim(convexEnv("N8N_WEBHOOK_BASE_URL") || "http://127.0.0.1:5678");
const MAILPIT = trim(process.env.MAILPIT_URL || "http://127.0.0.1:8025");
const INBOUND = convexEnv("N8N_INBOUND_SECRET"); // n8n -> Convex
const OUTBOUND = convexEnv("N8N_OUTBOUND_SECRET"); // Convex -> n8n

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
for (const url of [CONVEX, N8N, MAILPIT]) {
  if (!LOCAL_HOSTS.has(new URL(url).hostname) && process.env.ALLOW_REMOTE !== "1") {
    console.error(`Refusing to run against ${url}. Set ALLOW_REMOTE=1 if you really mean it.`);
    process.exit(2);
  }
}
if (!INBOUND || !OUTBOUND) {
  console.error("N8N_INBOUND_SECRET and N8N_OUTBOUND_SECRET must be set on the Convex deployment.");
  console.error("Run this from the project root while `npx convex dev` is running.");
  process.exit(2);
}

// ---------------------------------------------------------------------------
// Tokens

/** A JWT shaped like the real ones, with any part overridable. */
async function sign(claims, secret, options = {}) {
  const {
    alg = "HS256",
    iss = "lendloop-n8n",
    aud = "lendloop-convex",
    iat = nowSeconds(),
    exp = nowSeconds() + 300,
    jti = crypto.randomUUID(),
  } = options;
  const jwt = new SignJWT(claims).setProtectedHeader({ alg, typ: "JWT" });
  if (iss) jwt.setIssuer(iss);
  if (aud) jwt.setAudience(aud);
  if (iat !== null) jwt.setIssuedAt(iat);
  if (exp !== null) jwt.setExpirationTime(exp);
  if (jti) jwt.setJti(jti);
  return await jwt.sign(encoder.encode(secret));
}

/** Token Convex would send to n8n. */
const forN8n = (claims, secret = OUTBOUND, options = {}) =>
  sign(claims, secret, { iss: "lendloop-convex", aud: "lendloop-n8n", ...options });

/** An unsigned token: header says alg "none", signature is empty. */
function unsigned(claims) {
  const header = base64url.encode(JSON.stringify({ alg: "none", typ: "JWT" }));
  const payload = base64url.encode(
    JSON.stringify({ iss: "lendloop-n8n", aud: "lendloop-convex", iat: nowSeconds(), exp: nowSeconds() + 300, jti: crypto.randomUUID(), ...claims }),
  );
  return `${header}.${payload}.`;
}

/** Swaps the payload of a signed token, keeping the original signature. */
function withPayload(token, claims) {
  const [header, payload, signature] = token.split(".");
  const original = JSON.parse(new TextDecoder().decode(base64url.decode(payload)));
  return `${header}.${base64url.encode(JSON.stringify({ ...original, ...claims }))}.${signature}`;
}

// ---------------------------------------------------------------------------
// HTTP

async function post(url, token, { scheme = "Bearer" } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token !== undefined) headers.Authorization = `${scheme} ${token}`;
  const response = await fetch(url, { method: "POST", headers, body: "{}", signal: AbortSignal.timeout(30_000) });
  let body = null;
  try {
    body = await response.json();
  } catch {
    // not JSON
  }
  return { status: response.status, body };
}

const describe = (res) => `${res.status} ${JSON.stringify(res.body)}`;

function expectStatus(res, ...allowed) {
  if (!allowed.includes(res.status)) throw new Error(`expected ${allowed.join(" or ")}, got ${describe(res)}`);
}

/** Convex rejections are a bare 401 that says nothing about why. */
function expectBareUnauthorized(res) {
  expectStatus(res, 401);
  if (JSON.stringify(res.body) !== JSON.stringify({ error: "unauthorized" })) {
    throw new Error(`401 body should carry no detail, got ${JSON.stringify(res.body)}`);
  }
}

// ---------------------------------------------------------------------------
// Runner

let passed = 0;
let failed = 0;

async function check(name, run) {
  try {
    await run();
    passed++;
    console.log(`  \u2713 ${name}`);
  } catch (err) {
    failed++;
    console.log(`  \u2717 ${name}\n      ${err instanceof Error ? err.message : err}`);
  }
}

async function reachable(url) {
  try {
    await fetch(url, { signal: AbortSignal.timeout(5_000) });
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Checks

const OVERDUE = `${CONVEX}/automation/overdue-loans`;
const overdueClaims = () => ({ purpose: "overdue.list", today: todayUtc() });

async function convexChecks() {
  console.log(`\nConvex HTTP endpoints (n8n -> Convex) at ${CONVEX}`);

  await check("a correctly signed request is accepted (positive control)", async () => {
    const res = await post(OVERDUE, await sign(overdueClaims(), INBOUND));
    expectStatus(res, 200);
    if (!Array.isArray(res.body?.loans)) throw new Error(`expected { loans: [...] }, got ${describe(res)}`);
  });

  await check("no Authorization header is rejected", async () => {
    expectBareUnauthorized(await post(OVERDUE, undefined));
  });

  await check("a valid token under a non-Bearer scheme is rejected", async () => {
    expectBareUnauthorized(await post(OVERDUE, await sign(overdueClaims(), INBOUND), { scheme: "Basic" }));
  });

  await check("a string that is not a JWT is rejected", async () => {
    expectBareUnauthorized(await post(OVERDUE, "not-a-jwt"));
  });

  await check("a token signed with the wrong secret is rejected", async () => {
    expectBareUnauthorized(await post(OVERDUE, await sign(overdueClaims(), "wrong-secret-".repeat(4))));
  });

  await check('an unsigned token (alg "none") is rejected', async () => {
    expectBareUnauthorized(await post(OVERDUE, unsigned(overdueClaims())));
  });

  await check("HS512 with the right secret is rejected (algorithm is pinned to HS256)", async () => {
    expectBareUnauthorized(await post(OVERDUE, await sign(overdueClaims(), INBOUND, { alg: "HS512" })));
  });

  await check("a token signed with the Convex -> n8n secret is rejected (one secret per direction)", async () => {
    expectBareUnauthorized(await post(OVERDUE, await sign(overdueClaims(), OUTBOUND)));
  });

  await check("a token Convex sends to n8n cannot be bounced back to Convex", async () => {
    expectBareUnauthorized(await post(OVERDUE, await forN8n(overdueClaims())));
  });

  await check("the wrong issuer is rejected", async () => {
    expectBareUnauthorized(await post(OVERDUE, await sign(overdueClaims(), INBOUND, { iss: "someone-else" })));
  });

  await check("the wrong audience is rejected", async () => {
    expectBareUnauthorized(await post(OVERDUE, await sign(overdueClaims(), INBOUND, { aud: "someone-else" })));
  });

  await check("an expired token is rejected", async () => {
    const token = await sign(overdueClaims(), INBOUND, { iat: nowSeconds() - 600, exp: nowSeconds() - 300 });
    expectBareUnauthorized(await post(OVERDUE, token));
  });

  await check("a token older than five minutes is rejected even if exp is in the future", async () => {
    const token = await sign(overdueClaims(), INBOUND, { iat: nowSeconds() - 600, exp: nowSeconds() + 3600 });
    expectBareUnauthorized(await post(OVERDUE, token));
  });

  await check("a token without jti is rejected", async () => {
    expectBareUnauthorized(await post(OVERDUE, await sign(overdueClaims(), INBOUND, { jti: null })));
  });

  await check("a token without purpose is rejected", async () => {
    expectBareUnauthorized(await post(OVERDUE, await sign({ today: todayUtc() }, INBOUND)));
  });

  await check("a payload changed after signing is rejected", async () => {
    const original = await sign({ purpose: "reminder.claim", today: todayUtc() }, INBOUND);
    expectBareUnauthorized(await post(OVERDUE, withPayload(original, { purpose: "overdue.list" })));
  });

  await check("a token minted for another endpoint is rejected (purpose is bound to the route)", async () => {
    expectBareUnauthorized(await post(OVERDUE, await sign({ purpose: "reminder.claim", today: todayUtc() }, INBOUND)));
  });

  await check("a replayed overdue-list token is rejected: its answer holds email addresses", async () => {
    const token = await sign(overdueClaims(), INBOUND);
    expectStatus(await post(OVERDUE, token), 200);
    expectBareUnauthorized(await post(OVERDUE, token));
  });

  await check("an authenticated request with invalid input is still refused (400)", async () => {
    const res = await post(OVERDUE, await sign({ purpose: "overdue.list", today: "2020-01-01" }, INBOUND));
    expectStatus(res, 400);
  });

  console.log("\nOutbox: n8n cannot invent or complete events");

  await check("claiming an event that does not exist claims nothing", async () => {
    const res = await post(`${CONVEX}/automation/events/claim`, await sign({ purpose: "event.claim", eventKey: testKey() }, INBOUND));
    expectStatus(res, 200);
    if (res.body?.claimed !== false) throw new Error(`expected claimed: false, got ${describe(res)}`);
  });

  await check("a repeated claim with the same token gets the same answer and runs nothing twice", async () => {
    const token = await sign({ purpose: "event.claim", eventKey: testKey() }, INBOUND);
    const first = await post(`${CONVEX}/automation/events/claim`, token);
    const again = await post(`${CONVEX}/automation/events/claim`, token);
    expectStatus(again, first.status);
    if (JSON.stringify(again.body) !== JSON.stringify(first.body)) {
      throw new Error(`expected the first answer ${describe(first)}, got ${describe(again)}`);
    }
  });

  await check('reporting "sent" for an event that does not exist is refused', async () => {
    const token = await sign({ purpose: "event.complete", eventKey: testKey(), outcome: "sent" }, INBOUND);
    expectStatus(await post(`${CONVEX}/automation/events/complete`, token), 404);
  });
}

async function n8nChecks() {
  const WEBHOOK = `${N8N}/webhook/lendloop-request-event`;
  const decoy = "security-test@example.invalid";
  const notifyClaims = (eventKey = testKey()) => ({
    purpose: "request.notify",
    eventKey,
    requestStatus: "pending",
    recipientEmail: decoy,
    recipientName: "Security Test",
    otherPartyName: "Nobody",
    toolName: "Test tool",
    startDate: todayUtc(),
    endDate: todayUtc(),
    actionUrl: "http://localhost:3000/incoming",
  });

  console.log(`\nn8n webhook (Convex -> n8n) at ${N8N}`);

  // n8n's own JWT check answers 403; the workflow's claim check answers 401.
  await check("no token is rejected", async () => {
    expectStatus(await post(WEBHOOK, undefined), 401, 403);
  });

  await check("a token signed with the wrong secret is rejected", async () => {
    expectStatus(await post(WEBHOOK, await forN8n(notifyClaims(), "wrong-secret-".repeat(4))), 401, 403);
  });

  await check("a token signed with the n8n -> Convex secret is rejected (one secret per direction)", async () => {
    expectStatus(await post(WEBHOOK, await forN8n(notifyClaims(), INBOUND)), 401, 403);
  });

  await check("an expired token is rejected", async () => {
    const token = await forN8n(notifyClaims(), OUTBOUND, { iat: nowSeconds() - 600, exp: nowSeconds() - 300 });
    expectStatus(await post(WEBHOOK, token), 401, 403);
  });

  await check("a valid signature with the wrong purpose is rejected", async () => {
    expectStatus(await post(WEBHOOK, await forN8n({ ...notifyClaims(), purpose: "something.else" })), 401);
  });

  await check("a valid signature with the wrong audience is rejected", async () => {
    expectStatus(await post(WEBHOOK, await forN8n(notifyClaims(), OUTBOUND, { aud: "someone-else" })), 401, 403);
  });

  const token = await forN8n(notifyClaims());

  await check("a validly signed notification for an unknown event sends no email (claim before send)", async () => {
    const res = await post(WEBHOOK, token);
    expectStatus(res, 200);
    if (res.body?.skipped !== "not_found") throw new Error(`expected skipped: "not_found", got ${describe(res)}`);
  });

  await check("replaying that notification still sends no email", async () => {
    const res = await post(WEBHOOK, token);
    expectStatus(res, 200);
    if (res.body?.skipped !== "not_found") throw new Error(`expected skipped: "not_found", got ${describe(res)}`);
  });

  await check(`Mailpit received nothing for ${decoy}`, async () => {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${decoy}`)}`, {
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) throw new Error(`Mailpit search failed with ${res.status}`);
    const { messages_count: count } = await res.json();
    if (count !== 0) throw new Error(`expected 0 emails, found ${count}`);
  });
}

// ---------------------------------------------------------------------------

console.log("LendLoop security checks");

if (!(await reachable(CONVEX))) {
  console.error(`\nConvex is not reachable at ${CONVEX}. Start it with \`npm run dev\`.`);
  process.exit(2);
}
await convexChecks();

if (await reachable(`${N8N}/healthz`)) {
  await n8nChecks();
} else {
  failed++;
  console.log(`\n  \u2717 n8n is not reachable at ${N8N}. Start it with \`npm run n8n:up\`.`);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed === 0) console.log("Rejection reasons are in the Convex logs (`npx convex logs`).");
process.exit(failed === 0 ? 0 : 1);
