import { defineApp } from "convex/server";
import { v } from "convex/values";

// Declared env vars are validated at deploy time and typed via `env` from
// ./_generated/server. A missing required value fails the deploy instead of
// failing silently at runtime.
const app = defineApp({
  env: {
    CLERK_FRONTEND_API_URL: v.string(),
    // Base URL of n8n, e.g. http://127.0.0.1:5678 (no trailing slash). Use the
    // address n8n is bound to; "localhost" may resolve to IPv6 and miss it.
    N8N_WEBHOOK_BASE_URL: v.string(),
    // Two separate shared secrets, one per direction, so leaking one does not
    // let an attacker forge traffic the other way. Generate each with
    // `openssl rand -hex 32` and store the same value in the matching n8n
    // JWT credential.
    N8N_OUTBOUND_SECRET: v.string(), // Convex -> n8n
    N8N_INBOUND_SECRET: v.string(), // n8n -> Convex
    // Public URL of the web app, used for links in emails. Defaults to
    // http://localhost:3000 for local development.
    APP_BASE_URL: v.optional(v.string()),
  },
});

export default app;
