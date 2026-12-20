"use client";

// Public landing page. Reads tools.listPublic, which returns only name and
// category: no owner details reach a signed-out visitor.
import { useState } from "react";
import Link from "next/link";
import { SignInButton } from "@clerk/nextjs";
import { useConvexAuth, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { buttonClass, EmptyState } from "@/components/ui";
import { CategoryFilter } from "@/components/CategoryFilter";
import { CATEGORY_LABELS, type ToolCategory } from "@/lib/labels";

export default function Home() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const [category, setCategory] = useState<ToolCategory | "">("");
  const tools = useQuery(api.tools.listPublic, category ? { category } : {});

  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-12">
      <header className="mb-10 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold">LendLoop</h1>
          <p className="mt-1 text-zinc-600 dark:text-zinc-400">Borrow what you need. Lend what you don&apos;t.</p>
        </div>
        {isLoading ? null : isAuthenticated ? (
          <Link href="/tools" className={buttonClass}>
            Open LendLoop
          </Link>
        ) : (
          <SignInButton mode="modal" forceRedirectUrl="/tools" signUpForceRedirectUrl="/tools">
            <button className={buttonClass}>Sign in to lend or borrow</button>
          </SignInButton>
        )}
      </header>

      <section>
        <h2 className="mb-3 text-lg font-medium">Tools available in the neighborhood</h2>
        <div className="mb-4">
          <CategoryFilter value={category} onChange={setCategory} />
        </div>

        {tools === undefined ? (
          <p className="text-sm text-zinc-500 dark:text-zinc-400">Loading...</p>
        ) : tools.length === 0 ? (
          <EmptyState>No tools listed yet.</EmptyState>
        ) : (
          <ul className="divide-y divide-zinc-200 dark:divide-zinc-800 rounded-lg border border-zinc-200 dark:border-zinc-800">
            {tools.map((tool, i) => (
              <li key={i} className="flex items-center justify-between px-4 py-3">
                <span>{tool.name}</span>
                <span className="text-sm text-zinc-500 dark:text-zinc-400">{CATEGORY_LABELS[tool.category]}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
