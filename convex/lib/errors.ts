import { ConvexError } from "convex/values";

// Every expected failure is a ConvexError with a stable code the UI can rely
// on, plus a human-readable message. Unexpected errors stay plain Errors and
// reach the client only as a generic "Server Error".
export type ErrorCode =
  | "UNAUTHENTICATED"
  | "USER_NOT_REGISTERED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "INVALID_INPUT"
  | "CONFLICT";

export function fail(code: ErrorCode, message?: string): never {
  throw new ConvexError({ code, message: message ?? code });
}
