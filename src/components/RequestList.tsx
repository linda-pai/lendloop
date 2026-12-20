"use client";

// Shared list for "My requests" and "Incoming requests". Which buttons appear
// depends on the viewer's side; the server enforces the same rules.
import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { buttonClass, EmptyState, ErrorText, secondaryButtonClass, StatusBadge } from "@/components/ui";
import { AutomationActivity } from "@/components/AutomationActivity";
import { formatRange, localToday } from "@/lib/dates";
import { errorMessage } from "@/lib/errors";

type RequestRow = FunctionReturnType<typeof api.requests.listMine>[number];

export function RequestList({
  rows,
  viewer,
  empty,
}: {
  rows: RequestRow[] | undefined;
  viewer: "borrower" | "owner";
  empty: string;
}) {
  if (rows === undefined) return <p className="text-sm text-zinc-500 dark:text-zinc-400">Loading...</p>;
  if (rows.length === 0) return <EmptyState>{empty}</EmptyState>;
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((row) => (
        <RequestItem key={row._id} row={row} viewer={viewer} />
      ))}
    </ul>
  );
}

function RequestItem({ row, viewer }: { row: RequestRow; viewer: "borrower" | "owner" }) {
  const approve = useMutation(api.requests.approve);
  const decline = useMutation(api.requests.decline);
  const cancel = useMutation(api.requests.cancel);
  const markReturned = useMutation(api.loans.markReturned);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const pending = row.status === "pending";
  const activeLoan = row.loan?.status === "active" ? row.loan : null;

  return (
    <li className="flex flex-col gap-2 rounded-lg border border-zinc-200 dark:border-zinc-800 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-medium">
            {row.toolName} {row.toolDeleted && <span className="text-xs text-zinc-500 dark:text-zinc-400">(no longer listed)</span>}
          </h3>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {viewer === "borrower" ? `Lender: ${row.otherPartyName}` : `Requested by ${row.otherPartyName}`}
            {" · "}
            {formatRange(row.startDate, row.endDate)}
            {activeLoan && activeLoan.dueDate < localToday() && (
              <span className="font-medium text-red-700 dark:text-red-400"> · Overdue</span>
            )}
          </p>
        </div>
        <div className="flex gap-1">
          <StatusBadge status={row.status} />
          {row.loan && <StatusBadge status={row.loan.status === "active" ? "active" : "returned"} />}
        </div>
      </div>
      <AutomationActivity items={row.activity} otherPartyName={row.otherPartyName} />
      <ErrorText message={error} />
      <div className="flex gap-2">
        {viewer === "owner" && pending && (
          <>
            <button className={buttonClass} disabled={busy} onClick={() => run(() => approve({ requestId: row._id }))}>
              Approve
            </button>
            <button className={secondaryButtonClass} disabled={busy}
              onClick={() => run(() => decline({ requestId: row._id }))}>
              Decline
            </button>
          </>
        )}
        {viewer === "owner" && activeLoan && (
          <button className={buttonClass} disabled={busy}
            onClick={() => run(() => markReturned({ loanId: activeLoan._id }))}>
            Mark returned
          </button>
        )}
        {viewer === "borrower" && pending && (
          <button className={secondaryButtonClass} disabled={busy}
            onClick={() => run(() => cancel({ requestId: row._id }))}>
            Cancel request
          </button>
        )}
      </div>
    </li>
  );
}
