"use client";

// Page-level guard for signed-in views. It waits until the user record exists
// in Convex (every query below needs it). The layout always renders its
// children and the guard lives here, so Next.js can validate each page for
// instant navigation. Real access control still lives in Convex functions.
import type { ReactNode } from "react";
import { SignInButton } from "@clerk/nextjs";
import { useStoreUser } from "@/hooks/useStoreUser";
import { buttonClass, ErrorText } from "@/components/ui";

export function SignedInOnly({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated, error } = useStoreUser();
  if (isLoading) return <p className="text-sm text-zinc-500 dark:text-zinc-400">Loading...</p>;
  if (error) return <ErrorText message={error} />;
  if (!isAuthenticated) {
    return (
      <SignInButton mode="modal">
        <button className={buttonClass}>Sign in to lend or borrow</button>
      </SignInButton>
    );
  }
  return <>{children}</>;
}
