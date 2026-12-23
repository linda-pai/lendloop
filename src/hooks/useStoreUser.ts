"use client";

import { useEffect, useState } from "react";
import { useUser } from "@clerk/nextjs";
import { useConvexAuth, useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { errorMessage } from "@/lib/errors";

/**
 * After sign-in, makes sure the user has a record in Convex (users.store).
 * Use this instead of useConvexAuth on pages whose queries need that record.
 */
export function useStoreUser() {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const { user } = useUser();
  const storeUser = useMutation(api.users.store);
  const [userId, setUserId] = useState<Id<"users"> | null>(null);
  // Registration can be refused (for example, an account without an email).
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    storeUser().then(
      (id) => {
        if (!cancelled) setUserId(id);
      },
      (err: unknown) => {
        if (!cancelled) setError(errorMessage(err));
      },
    );
    return () => {
      cancelled = true;
      setUserId(null);
      setError(null);
    };
    // Re-run when a different Clerk user signs in.
  }, [isAuthenticated, storeUser, user?.id]);

  return {
    isLoading: isLoading || (isAuthenticated && userId === null && error === null),
    isAuthenticated: isAuthenticated && userId !== null,
    error,
  };
}
