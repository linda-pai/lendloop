"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Doc } from "../../../../convex/_generated/dataModel";
import {
  buttonClass,
  dangerButtonClass,
  EmptyState,
  ErrorText,
  inputClass,
  PageTitle,
  secondaryButtonClass,
} from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  CONDITION_LABELS,
  CONDITIONS,
  type ToolCategory,
  type ToolCondition,
} from "@/lib/labels";
import { SignedInOnly } from "@/components/SignedInOnly";
import { AvailabilityBadge } from "@/components/AvailabilityBadge";
import type { Booking } from "@/lib/availability";

type ToolInput = { name: string; category: ToolCategory; condition: ToolCondition; description: string };
type Listing = Pick<Doc<"tools">, "_id" | "name" | "category" | "condition" | "description"> & { bookings: Booking[] };

const EMPTY: ToolInput = { name: "", category: "power_tools", condition: "good", description: "" };

export default function ListingsPage() {
  return (
    <SignedInOnly>
      <ListingsView />
    </SignedInOnly>
  );
}

function ListingsView() {
  const listings = useQuery(api.tools.myListings);
  const createTool = useMutation(api.tools.create);

  return (
    <>
      <PageTitle title="My listings" subtitle="Tools you lend to the neighborhood." />
      <section className="mb-8 rounded-lg border border-zinc-200 dark:border-zinc-800 p-4">
        <h2 className="mb-3 font-medium">List a tool</h2>
        <ToolForm submitLabel="List tool" onSubmit={(input) => createTool(input)} resetOnSuccess />
      </section>

      {listings === undefined ? (
        <p className="text-sm text-zinc-500 dark:text-zinc-400">Loading...</p>
      ) : listings.length === 0 ? (
        <EmptyState>You haven&apos;t listed any tools yet.</EmptyState>
      ) : (
        <ul className="flex flex-col gap-3">
          {listings.map((tool) => (
            <ListingRow key={tool._id} tool={tool} />
          ))}
        </ul>
      )}
    </>
  );
}

function ListingRow({ tool }: { tool: Listing }) {
  const updateTool = useMutation(api.tools.update);
  const removeTool = useMutation(api.tools.remove);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (editing) {
    return (
      <li className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-4">
        <ToolForm
          initial={tool}
          submitLabel="Save"
          onSubmit={async (input) => {
            await updateTool({ toolId: tool._id, ...input });
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      </li>
    );
  }

  async function remove() {
    setError(null);
    try {
      await removeTool({ toolId: tool._id });
    } catch (err) {
      setError(errorMessage(err));
      setConfirming(false);
    }
  }

  return (
    <li className="flex flex-col gap-2 rounded-lg border border-zinc-200 dark:border-zinc-800 p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-medium">{tool.name}</h3>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {CATEGORY_LABELS[tool.category]} · {CONDITION_LABELS[tool.condition]} condition
          </p>
        </div>
        <AvailabilityBadge bookings={tool.bookings} />
      </div>
      {tool.description && <p className="text-sm text-zinc-700 dark:text-zinc-300">{tool.description}</p>}
      <ErrorText message={error} />
      <div className="flex gap-2">
        <button className={secondaryButtonClass} onClick={() => setEditing(true)}>
          Edit
        </button>
        {confirming ? (
          <>
            <button className={dangerButtonClass} onClick={remove}>
              Confirm delete
            </button>
            <button className={secondaryButtonClass} onClick={() => setConfirming(false)}>
              Keep
            </button>
          </>
        ) : (
          <button className={dangerButtonClass} onClick={() => setConfirming(true)}>
            Delete
          </button>
        )}
      </div>
    </li>
  );
}

function ToolForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
  resetOnSuccess,
}: {
  initial?: ToolInput;
  submitLabel: string;
  onSubmit: (input: ToolInput) => Promise<unknown>;
  onCancel?: () => void;
  resetOnSuccess?: boolean;
}) {
  const [form, setForm] = useState<ToolInput>(() =>
    initial
      ? { name: initial.name, category: initial.category, condition: initial.condition, description: initial.description }
      : EMPTY,
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit(form);
      if (resetOnSuccess) setForm(EMPTY);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm sm:col-span-2">
        Name
        <input className={inputClass} value={form.name} maxLength={80} required
          onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </label>
      <label className="text-sm">
        Category
        <select className={inputClass} value={form.category}
          onChange={(e) => setForm({ ...form, category: e.target.value as ToolCategory })}>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>
          ))}
        </select>
      </label>
      <label className="text-sm">
        Condition
        <select className={inputClass} value={form.condition}
          onChange={(e) => setForm({ ...form, condition: e.target.value as ToolCondition })}>
          {CONDITIONS.map((c) => (
            <option key={c} value={c}>{CONDITION_LABELS[c]}</option>
          ))}
        </select>
      </label>
      <label className="text-sm sm:col-span-2">
        Short description
        <textarea className={inputClass} rows={2} value={form.description} maxLength={500}
          onChange={(e) => setForm({ ...form, description: e.target.value })} />
      </label>
      <div className="flex flex-col gap-2 sm:col-span-2">
        <ErrorText message={error} />
        <div className="flex gap-2">
          <button type="submit" className={buttonClass} disabled={busy}>
            {busy ? "Saving..." : submitLabel}
          </button>
          {onCancel && (
            <button type="button" className={secondaryButtonClass} onClick={onCancel}>
              Cancel
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
