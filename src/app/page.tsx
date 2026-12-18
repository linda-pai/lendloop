"use client";

// Phase 0 connectivity check. Replaced by the real public page in Phase 2.
import { SignInButton, UserButton } from "@clerk/nextjs";
import { Authenticated, AuthLoading, Unauthenticated, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";

export default function Home() {
  const me = useQuery(api.hello.whoami);

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-6 p-10">
      <h1 className="text-2xl font-semibold">LendLoop: Phase 0 check</h1>

      <section className="rounded border p-4">
        <h2 className="font-medium">Clerk</h2>
        <AuthLoading>Loading auth...</AuthLoading>
        <Unauthenticated>
          <SignInButton mode="modal">
            <button className="mt-2 rounded bg-black px-3 py-1.5 text-white">
              Sign in to lend or borrow
            </button>
          </SignInButton>
        </Unauthenticated>
        <Authenticated>
          <div className="mt-2 flex items-center gap-2">
            <UserButton /> Signed in (Convex has a valid token)
          </div>
        </Authenticated>
      </section>

      <section className="rounded border p-4">
        <h2 className="font-medium">Convex whoami</h2>
        <pre className="mt-2 text-sm">
          {me === undefined ? "loading..." : JSON.stringify(me)}
        </pre>
      </section>
    </main>
  );
}
