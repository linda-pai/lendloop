"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import {
  Badge,
  buttonClass,
  EmptyState,
  ErrorText,
  inputClass,
  PageTitle,
  secondaryButtonClass,
} from "@/components/ui";
import { addDaysLocal, localToday } from "@/lib/dates";
import { errorMessage } from "@/lib/errors";
import { CATEGORIES, CATEGORY_LABELS, CONDITION_LABELS, type ToolCategory } from "@/lib/labels";
import { SignedInOnly } from "@/components/SignedInOnly";

export default function ToolsPage() {
  return (
    <SignedInOnly>
      <ToolsView />
    </SignedInOnly>
  );
}

function ToolsView() {
  const [category, setCategory] = useState<ToolCategory | "">("");
  const tools = useQuery(api.tools.list, category ? { category } : {});

  return (
    <>
      <PageTitle title="All tools" subtitle="Everything your neighbors are lending." />
      <label className="mb-4 flex max-w-xs items-center gap-2 text-sm">
        Category
        <select
          className={inputClass}
          value={category}
          onChange={(e) => setCategory(e.target.value as ToolCategory | "")}
        >
          <option value="">All</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABELS[c]}
            </option>
          ))}
        </select>
      </label>

      {tools === undefined ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">Loading...</p>
      ) : tools.length === 0 ? (
        <EmptyState>No tools in this category yet.</EmptyState>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {tools.map((tool) => (
            <li key={tool._id} className="flex flex-col gap-2 rounded-lg border border-zinc-200 dark:border-zinc-800 p-4">
              <div className="flex items-start justify-between gap-2">
                <h2 className="font-medium">{tool.name}</h2>
                {tool.onLoan ? <Badge tone="amber">On loan</Badge> : <Badge tone="green">Available</Badge>}
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {CATEGORY_LABELS[tool.category]} · {CONDITION_LABELS[tool.condition]} condition
              </p>
              {tool.description && <p className="text-sm text-zinc-700 dark:text-zinc-300">{tool.description}</p>}
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                Lent by {tool.isMine ? "you" : tool.owner.name}{" "}
                {tool.owner.isTrustedLender && <Badge tone="blue">Trusted Lender</Badge>}
              </p>
              {!tool.isMine &&
                (tool.requestedByMe ? (
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    You&apos;ve requested this tool.{" "}
                    <Link href="/requests" className="underline">
                      See My requests
                    </Link>
                  </p>
                ) : (
                  <RequestForm toolId={tool._id} />
                ))}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function RequestForm({ toolId }: { toolId: Id<"tools"> }) {
  const createRequest = useMutation(api.requests.create);
  const [open, setOpen] = useState(false);
  const [startDate, setStartDate] = useState(() => localToday());
  const [endDate, setEndDate] = useState(() => addDaysLocal(localToday(), 2));
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  if (sent) return <p className="text-sm text-green-700 dark:text-green-400">Request sent. Track it under My requests.</p>;
  if (!open) {
    return (
      <button className={`${secondaryButtonClass} self-start`} onClick={() => setOpen(true)}>
        Request to borrow
      </button>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await createRequest({ toolId, startDate, endDate });
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-md bg-zinc-50 dark:bg-zinc-900 p-3">
      <div className="flex gap-2">
        <label className="flex-1 text-xs">
          From
          <input type="date" className={inputClass} value={startDate} min={localToday()} required
            onChange={(e) => setStartDate(e.target.value)} />
        </label>
        <label className="flex-1 text-xs">
          To
          <input type="date" className={inputClass} value={endDate} min={startDate} required
            onChange={(e) => setEndDate(e.target.value)} />
        </label>
      </div>
      <ErrorText message={error} />
      <div className="flex gap-2">
        <button type="submit" className={buttonClass} disabled={busy}>
          {busy ? "Sending..." : "Send request"}
        </button>
        <button type="button" className={secondaryButtonClass} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
