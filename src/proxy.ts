import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

// Makes the Clerk session available to the app, and sends signed-in visitors
// from the public landing page straight to the tools list.
//
// That redirect is convenience, not access control. The proxy deliberately
// does not guard routes: each signed-in page renders <SignedInOnly>, and every
// Convex function checks the caller itself, which is where access control has
// to live because the browser talks to Convex directly.
export default clerkMiddleware(async (auth, req) => {
  if (req.nextUrl.pathname === "/") {
    const { userId } = await auth();
    if (userId) return NextResponse.redirect(new URL("/tools", req.url));
  }
});

export const config = {
  matcher: [
    // Skip Next.js internals and static files, unless found in search params
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    // Always run for API routes
    "/(api|trpc)(.*)",
  ],
};
