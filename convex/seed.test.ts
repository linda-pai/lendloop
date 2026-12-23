// The demo seed and seed:admin, as a reviewer runs them.
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const signUp = async (t: ReturnType<typeof convexTest>, key: string) => {
  const user = t.withIdentity({ tokenIdentifier: `test|${key}`, name: key, email: `${key}+clerk_test@example.com` });
  await user.mutation(api.users.store, {});
  return user;
};

test("the seed leaves you a regular user; seed:admin finds you even after a second account signs up", async () => {
  const t = convexTest(schema, modules);
  const you = await signUp(t, "you");
  await t.mutation(internal.seed.run, {});
  expect((await you.query(api.users.me, {}))?.role).toBe("user");

  const second = await signUp(t, "you2");
  await t.mutation(internal.seed.makeAdmin, {});
  expect((await you.query(api.users.me, {}))?.role).toBe("admin");
  expect((await second.query(api.users.me, {}))?.role).toBe("user");
});

test("seed:reset clears the demo and keeps real accounts, so the seed can run again", async () => {
  const t = convexTest(schema, modules);
  const you = await signUp(t, "you");
  await t.mutation(internal.seed.run, {});
  await t.mutation(internal.seed.makeAdmin, {});
  await t.mutation(internal.seed.reset, {});

  expect(await you.query(api.users.me, {})).toMatchObject({ role: "user" });
  expect(await you.query(api.tools.list, {})).toHaveLength(0);
  await t.mutation(internal.seed.run, {});
  expect((await you.query(api.tools.list, {})).length).toBeGreaterThan(0);
});
