// The only file allowed to import the raw `query` / `mutation` / `action`
// builders (enforced by ESLint). Every public function is built from one of
// these wrappers, so a new function is authenticated unless its author
// deliberately picks a `public*` builder.
//
// The wrappers answer "who is calling, and what role do they have".
// Whether the caller may touch a particular tool, request or loan depends on
// the arguments, so that check stays inside each function (see ./auth.ts).
import { customCtx, customMutation, customQuery } from "convex-helpers/server/customFunctions";
// eslint-disable-next-line no-restricted-imports
import { mutation, query } from "../_generated/server";
import { fail } from "./errors";
import { requireAdmin, requireUser } from "./auth";

/** Signed in and registered. `ctx.user` is the caller's record. */
export const userQuery = customQuery(
  query,
  customCtx(async (ctx) => ({ user: await requireUser(ctx) })),
);
export const userMutation = customMutation(
  mutation,
  customCtx(async (ctx) => ({ user: await requireUser(ctx) })),
);

/** Admins only. `ctx.user` is the admin's record. */
export const adminQuery = customQuery(
  query,
  customCtx(async (ctx) => ({ user: await requireAdmin(ctx) })),
);
export const adminMutation = customMutation(
  mutation,
  customCtx(async (ctx) => ({ user: await requireAdmin(ctx) })),
);

/**
 * Signed in, but possibly not registered yet. Only for `users.store`, which is
 * what registers the user. `ctx.identity` is the verified Clerk identity.
 */
export const identityMutation = customMutation(
  mutation,
  customCtx(async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) fail("UNAUTHENTICATED");
    return { identity };
  }),
);

/**
 * No authentication. Each use must say in a comment why it is safe to expose
 * and must return an explicit projection, never whole documents.
 */
export const publicQuery = query;
