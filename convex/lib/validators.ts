import { v } from "convex/values";

// Shared validators so the schema and function args can never drift apart.

export const role = v.union(v.literal("user"), v.literal("admin"));

export const toolCategory = v.union(
  v.literal("power_tools"),
  v.literal("hand_tools"),
  v.literal("garden"),
  v.literal("kitchen"),
  v.literal("camping"),
  v.literal("ladders"),
  v.literal("cleaning"),
  v.literal("other"),
);

export const toolCondition = v.union(
  v.literal("new"),
  v.literal("good"),
  v.literal("fair"),
  v.literal("worn"),
);

// "deleted" covers both an owner deleting their listing and an admin removing
// it; `deletedBy` records who did it. Rows are kept so loan history stays valid.
export const toolStatus = v.union(v.literal("active"), v.literal("deleted"));

export const requestStatus = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
);

export const loanStatus = v.union(v.literal("active"), v.literal("returned"));

export const automationKind = v.union(
  v.literal("request_notification"),
  v.literal("overdue_reminder"),
);

// queued: waiting for Convex to deliver to n8n (request notifications only)
// claimed: n8n took it and is sending; sent: done; failed: gave up, visible to admins
export const automationStatus = v.union(
  v.literal("queued"),
  v.literal("claimed"),
  v.literal("sent"),
  v.literal("failed"),
);

// Calendar dates as "YYYY-MM-DD". Lending works in whole days, and plain date
// strings avoid timezone drift and compare correctly as strings.
export const isoDate = v.string();
