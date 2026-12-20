import { clerkMiddleware } from "@clerk/nextjs/server";

// Only makes the Clerk session available to the app. It deliberately does not
// guard routes by path: each signed-in page renders <SignedInOnly>, and every
// Convex function checks the caller itself, which is where access control has
// to live because the browser talks to Convex directly.
export default clerkMiddleware();

export const config = {
  matcher: [
    // Skip Next.js internals and static files, unless found in search params
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    // Always run for API routes
    "/(api|trpc)(.*)",
  ],
};
