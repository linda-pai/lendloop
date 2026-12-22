// HTTP endpoints for n8n (port 3211 locally, *.convex.site in the cloud).
//
// There is no Clerk session here, so every route goes through `fromN8n`:
//   1. Bearer token must be a valid HS256 JWT signed with N8N_INBOUND_SECRET,
//      issued by n8n for Convex, at most five minutes old (verifyFromN8n).
//   2. Its `purpose` claim must match the route, so a token minted for one
//      endpoint cannot be used on another.
//   3. Its `jti` (token id) is recorded on first use.
// Only then are the claims passed to an internal function. Rejections return a
// bare 401 with no detail; the reason goes to the Convex logs.
//
// A repeated token id (n8n retrying after a lost response, or someone
// replaying a captured request) never runs the handler twice:
// - Endpoints that change state remember their answer and give the same one
//   again. A retry after a lost "claimed: true" still learns it holds the
//   claim and sends the email; a replay changes nothing.
// - The overdue list is never repeated: its answer holds email addresses,
//   which a replay must not get back. A repeat is a bare 401.
// - If the handler fails on our side (500), the token id is released, so the
//   retry runs again.
import { httpRouter } from "convex/server";
import { ConvexError } from "convex/values";
import type { JWTPayload } from "jose";
import { env, httpAction, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { verifyFromN8n } from "./lib/automationTokens";
import { fail } from "./lib/errors";
import { assertIsoDate, isPlausibleToday } from "./lib/validation";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const unauthorized = () => json({ error: "unauthorized" }, 401);

function claimString(claims: JWTPayload, name: string, { optional = false } = {}): string {
  const value = claims[name];
  if (value === undefined && optional) return "";
  if (typeof value !== "string" || value.length === 0 || value.length > 1000) {
    fail("INVALID_INPUT", `Claim "${name}" must be a non-empty string`);
  }
  return value;
}

function fromN8n(
  purpose: string,
  handle: (ctx: ActionCtx, claims: JWTPayload) => Promise<Response>,
  { repeatable }: { repeatable: boolean },
) {
  return httpAction(async (ctx, request) => {
    const header = request.headers.get("Authorization") ?? "";
    const token = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
    if (!token) return unauthorized();

    let claims: JWTPayload;
    try {
      claims = await verifyFromN8n(token, env.N8N_INBOUND_SECRET);
    } catch (err) {
      console.warn(`Rejected n8n call to ${purpose}: ${err instanceof Error ? err.message : err}`);
      return unauthorized();
    }
    if (claims.purpose !== purpose) {
      console.warn(`Rejected n8n call to ${purpose}: token purpose is ${String(claims.purpose)}`);
      return unauthorized();
    }
    const jti = claims.jti!;
    const seen = await ctx.runMutation(internal.automation.consumeTokenId, {
      jti,
      expiresAt: claims.exp! * 1000,
    });
    if (!seen.fresh) {
      if (repeatable && seen.response) {
        console.info(`Repeated n8n call to ${purpose} with token ${jti}: same answer, nothing run`);
        return new Response(seen.response.body, {
          status: seen.response.status,
          headers: { "Content-Type": "application/json" },
        });
      }
      console.warn(`Rejected n8n call to ${purpose}: token ${jti} was already used`);
      return unauthorized();
    }

    let response: Response;
    try {
      response = await handle(ctx, claims);
    } catch (err) {
      if (err instanceof ConvexError) {
        response = json({ error: (err.data as { code?: string }).code ?? "INVALID_INPUT" }, 400);
      } else {
        console.error(`n8n call to ${purpose} failed`, err);
        await ctx.runMutation(internal.automation.releaseTokenId, { jti });
        return json({ error: "internal" }, 500);
      }
    }
    if (repeatable) {
      await ctx.runMutation(internal.automation.rememberTokenResponse, {
        jti,
        status: response.status,
        body: await response.clone().text(),
      });
    }
    return response;
  });
}

const http = httpRouter();

// Daily reminders, step 1: which loans need a reminder today?
http.route({
  path: "/automation/overdue-loans",
  method: "POST",
  handler: fromN8n("overdue.list", async (ctx, claims) => {
    const today = assertIsoDate(claimString(claims, "today"), "today");
    if (!isPlausibleToday(today, Date.now())) fail("INVALID_INPUT", "today is not plausible");
    const loans = await ctx.runQuery(internal.automation.listOverdue, { today });
    return json({ loans });
  }, { repeatable: false }),
});

// Daily reminders, step 2: claim one loan's reminder for today.
http.route({
  path: "/automation/reminders/claim",
  method: "POST",
  handler: fromN8n("reminder.claim", async (ctx, claims) => {
    const date = assertIsoDate(claimString(claims, "date"), "date");
    const result = await ctx.runMutation(internal.automation.claimReminder, {
      loanId: claimString(claims, "loanId"),
      date,
    });
    return json({ ...result, key: `reminder:${claimString(claims, "loanId")}:${date}` });
  }, { repeatable: true }),
});

// Request notifications: claim the event before sending the email.
http.route({
  path: "/automation/events/claim",
  method: "POST",
  handler: fromN8n("event.claim", async (ctx, claims) => {
    const result = await ctx.runMutation(internal.automation.claimEvent, {
      key: claimString(claims, "eventKey"),
    });
    return json(result);
  }, { repeatable: true }),
});

// Both workflows: report the outcome of a claimed event.
http.route({
  path: "/automation/events/complete",
  method: "POST",
  handler: fromN8n("event.complete", async (ctx, claims) => {
    const outcome = claimString(claims, "outcome");
    if (outcome !== "sent" && outcome !== "failed") fail("INVALID_INPUT", "outcome must be sent or failed");
    const error = claimString(claims, "error", { optional: true });
    const result = await ctx.runMutation(internal.automation.completeEvent, {
      key: claimString(claims, "eventKey"),
      outcome,
      error: error || undefined,
    });
    return json(result, result.ok ? 200 : 404);
  }, { repeatable: true }),
});

// Error workflow: record a failed n8n execution so admins see it in the app.
http.route({
  path: "/automation/failures",
  method: "POST",
  handler: fromN8n("workflow.failure", async (ctx, claims) => {
    await ctx.runMutation(internal.automation.recordWorkflowFailure, {
      workflow: claimString(claims, "workflow"),
      node: claimString(claims, "node", { optional: true }) || "unknown",
      message: claimString(claims, "message", { optional: true }) || "unknown",
      executionId: claimString(claims, "executionId", { optional: true }) || "unknown",
    });
    return json({ ok: true });
  }, { repeatable: true }),
});

export default http;
