import { defineApp } from "convex/server";
import { v } from "convex/values";

// Declared env vars are validated at deploy time and typed via `env` from
// ./_generated/server. A missing required value fails the deploy instead of
// failing silently at runtime.
const app = defineApp({
  env: {
    CLERK_FRONTEND_API_URL: v.string(),
    // Optional until the n8n integration lands in Phase 3.
    N8N_WEBHOOK_BASE_URL: v.optional(v.string()),
  },
});

export default app;
