"use client";

// Phase 0/1 connectivity check. Replaced by the real public page in Phase 2.
import { SignInButton, UserButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useStoreUser } from "@/hooks/useStoreUser";

export default function Home() {
  const { isLoading, isAuthenticated } = useStoreUser();

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-6 p-10">
      <h1 className="text-2xl font-semibold">LendLoop: setup check</h1>

      <section className="rounded border p-4">
        <h2 className="font-medium">Clerk</h2>
        {isLoading ? (
          <p className="mt-2">Loading auth...</p>
        ) : isAuthenticated ? (
          <div className="mt-2 flex items-center gap-2">
            <UserButton /> Signed in and stored in Convex
          </div>
        ) : (
          <SignInButton mode="modal">
            <button className="mt-2 rounded bg-black px-3 py-1.5 text-white">
              Sign in to lend or borrow
            </button>
          </SignInButton>
        )}
      </section>

      {isAuthenticated && <SignedInChecks />}
    </main>
  );
}

function SignedInChecks() {
  const whoami = useQuery(api.hello.whoami);
  const me = useQuery(api.users.me);

  return (
    <>
      <section className="rounded border p-4">
        <h2 className="font-medium">Convex whoami (token claims present?)</h2>
        <pre className="mt-2 text-sm">{JSON.stringify(whoami, null, 2) ?? "loading..."}</pre>
      </section>
      <section className="rounded border p-4">
        <h2 className="font-medium">users.me (role lives in Convex)</h2>
        <pre className="mt-2 text-sm">{JSON.stringify(me, null, 2) ?? "loading..."}</pre>
      </section>
    </>
  );
}
