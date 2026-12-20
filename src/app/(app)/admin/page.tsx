"use client";

// Admin tools. Hiding this page from non-admins is only UX: every query and
// mutation used here calls requireAdmin on the server.
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import {
  Badge,
  dangerButtonClass,
  EmptyState,
  ErrorText,
  PageTitle,
  secondaryButtonClass,
  StatusBadge,
} from "@/components/ui";
import { formatRange } from "@/lib/dates";
import { errorMessage } from "@/lib/errors";
import { SignedInOnly } from "@/components/SignedInOnly";

export default function AdminPage() {
  return (
    <SignedInOnly>
      <AdminView />
    </SignedInOnly>
  );
}

function AdminView() {
  const me = useQuery(api.users.me);
  if (me === undefined) return <p className="text-sm text-zinc-500">Loading...</p>;
  if (me?.role !== "admin") return <EmptyState>This page is for admins.</EmptyState>;
  return (
    <>
      <PageTitle title="Admin" subtitle="Moderate listings, review loans and mark Trusted Lenders." />
      <div className="flex flex-col gap-10">
        <AllLoans />
        <Users />
        <Listings />
      </div>
    </>
  );
}

function AllLoans() {
  const loans = useQuery(api.loans.adminListAll);
  return (
    <section>
      <h2 className="mb-3 font-medium">All loans</h2>
      {loans === undefined ? (
        <p className="text-sm text-zinc-500">Loading...</p>
      ) : loans.length === 0 ? (
        <EmptyState>No loans yet.</EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-zinc-200">
          <table className="w-full text-left text-sm">
            <thead className="bg-zinc-50 text-zinc-600">
              <tr>
                <th className="px-3 py-2 font-medium">Tool</th>
                <th className="px-3 py-2 font-medium">Lender</th>
                <th className="px-3 py-2 font-medium">Borrower</th>
                <th className="px-3 py-2 font-medium">Dates</th>
                <th className="px-3 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200">
              {loans.map((loan) => (
                <tr key={loan._id}>
                  <td className="px-3 py-2">{loan.toolName}</td>
                  <td className="px-3 py-2">{loan.lenderName}</td>
                  <td className="px-3 py-2">{loan.borrowerName}</td>
                  <td className="px-3 py-2">{formatRange(loan.startDate, loan.dueDate)}</td>
                  <td className="px-3 py-2"><StatusBadge status={loan.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Users() {
  const users = useQuery(api.users.adminList);
  const setTrusted = useMutation(api.users.adminSetTrustedLender);
  const [error, setError] = useState<string | null>(null);

  async function toggle(userId: Id<"users">, isTrustedLender: boolean) {
    setError(null);
    try {
      await setTrusted({ userId, isTrustedLender });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <section>
      <h2 className="mb-3 font-medium">Lenders</h2>
      <ErrorText message={error} />
      {users === undefined ? (
        <p className="text-sm text-zinc-500">Loading...</p>
      ) : (
        <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200">
          {users.map((user) => (
            <li key={user._id} className="flex items-center justify-between px-4 py-2 text-sm">
              <span className="flex items-center gap-2">
                {user.name}
                {user.role === "admin" && <Badge>Admin</Badge>}
                {user.isTrustedLender && <Badge tone="blue">Trusted Lender</Badge>}
              </span>
              <button className={secondaryButtonClass} onClick={() => toggle(user._id, !user.isTrustedLender)}>
                {user.isTrustedLender ? "Remove Trusted" : "Mark Trusted"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Listings() {
  const tools = useQuery(api.tools.list, {});
  const adminRemove = useMutation(api.tools.adminRemove);
  const [confirmingId, setConfirmingId] = useState<Id<"tools"> | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function remove(toolId: Id<"tools">) {
    setError(null);
    try {
      await adminRemove({ toolId });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setConfirmingId(null);
    }
  }

  return (
    <section>
      <h2 className="mb-3 font-medium">Listings</h2>
      <ErrorText message={error} />
      {tools === undefined ? (
        <p className="text-sm text-zinc-500">Loading...</p>
      ) : tools.length === 0 ? (
        <EmptyState>No listings.</EmptyState>
      ) : (
        <ul className="divide-y divide-zinc-200 rounded-lg border border-zinc-200">
          {tools.map((tool) => (
            <li key={tool._id} className="flex items-center justify-between px-4 py-2 text-sm">
              <span>
                {tool.name} <span className="text-zinc-500">by {tool.isMine ? "you" : tool.owner.name}</span>
              </span>
              {confirmingId === tool._id ? (
                <span className="flex gap-2">
                  <button className={dangerButtonClass} onClick={() => remove(tool._id)}>Confirm remove</button>
                  <button className={secondaryButtonClass} onClick={() => setConfirmingId(null)}>Keep</button>
                </span>
              ) : (
                <button className={dangerButtonClass} onClick={() => setConfirmingId(tool._id)}>Remove</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
