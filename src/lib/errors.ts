import { ConvexError } from "convex/values";

/** User-facing text for a failed Convex call. */
export function errorMessage(error: unknown): string {
  if (error instanceof ConvexError) {
    const data = error.data as { message?: string } | undefined;
    if (data?.message) return data.message;
  }
  return "Something went wrong. Please try again.";
}
