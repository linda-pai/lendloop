"use client";

// Per-request automation log: which emails went out, to whom, and when.
// "Overdue reminder sent to Bob · 2 days ago".
import type { FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import { useNow } from "@/hooks/useNow";
import { timeAgo } from "@/lib/time";

type Activity = FunctionReturnType<typeof api.requests.listMine>[number]["activity"][number];

const WHAT: Record<string, string> = {
  pending: "New request email",
  approved: "Approval email",
  declined: "Decline email",
  cancelled: "Cancellation email",
};

function describe(item: Activity, otherPartyName: string): string {
  const what =
    item.kind === "overdue_reminder" ? "Overdue reminder" : (WHAT[item.requestStatus ?? ""] ?? "Email");
  const to = item.toViewer ? "you" : otherPartyName;
  if (item.state === "sent") return `${what} sent to ${to}`;
  if (item.state === "failed") return `${what} to ${to} could not be sent`;
  return `${what} to ${to} is on its way`;
}

export function AutomationActivity({
  items,
  otherPartyName,
}: {
  items: Activity[];
  otherPartyName: string;
}) {
  const now = useNow();
  if (items.length === 0) return null;
  const latest = `${describe(items[0], otherPartyName)} · ${timeAgo(items[0].at, now)}`;
  if (items.length === 1) return <p className="text-xs text-zinc-500 dark:text-zinc-400">{latest}</p>;
  return (
    <details className="text-xs text-zinc-500 dark:text-zinc-400">
      <summary className="cursor-pointer select-none">
        {latest} (+{items.length - 1} more)
      </summary>
      <ul className="mt-1 flex flex-col gap-0.5 pl-4">
        {items.slice(1).map((item) => (
          <li key={item._id} className={item.state === "failed" ? "text-red-700 dark:text-red-400" : undefined}>
            {describe(item, otherPartyName)} · {timeAgo(item.at, now)}
          </li>
        ))}
      </ul>
    </details>
  );
}
