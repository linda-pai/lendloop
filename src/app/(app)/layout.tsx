"use client";

// Shell for signed-in pages. The proxy already redirects signed-out visitors;
// this layout also waits until the user record exists in Convex, because every
// query below needs it. Real access control still lives in Convex functions.
import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { SignInButton, UserButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { useStoreUser } from "@/hooks/useStoreUser";
import { buttonClass } from "@/components/ui";

const NAV = [
  { href: "/tools", label: "All tools" },
  { href: "/listings", label: "My listings" },
  { href: "/requests", label: "My requests" },
  { href: "/incoming", label: "Incoming requests" },
];

export default function AppLayout({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated } = useStoreUser();

  if (isLoading) {
    return <p className="p-10 text-sm text-zinc-500">Loading...</p>;
  }
  if (!isAuthenticated) {
    return (
      <div className="p-10">
        <SignInButton mode="modal">
          <button className={buttonClass}>Sign in to lend or borrow</button>
        </SignInButton>
      </div>
    );
  }
  return <SignedInShell>{children}</SignedInShell>;
}

function SignedInShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const me = useQuery(api.users.me);
  const items = me?.role === "admin" ? [...NAV, { href: "/admin", label: "Admin" }] : NAV;

  return (
    <div className="mx-auto w-full max-w-4xl px-6 py-8">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 pb-4">
        <Link href="/" className="text-lg font-semibold">
          LendLoop
        </Link>
        <nav className="flex flex-wrap gap-1 text-sm">
          {items.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`rounded-md px-3 py-1.5 ${
                pathname === item.href ? "bg-zinc-900 text-white" : "hover:bg-zinc-100"
              }`}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <UserButton />
      </header>
      <main>{children}</main>
    </div>
  );
}
