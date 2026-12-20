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
} from "@/components/ui";
import { formatRange } from "@/lib/dates";
import { errorMessage } from "@/lib/errors";
import { timeAgo } from "@/lib/time";
import { requestState } from "@/lib/availability";
import { localToday } from "@/lib/dates";
import { useNow } from "@/hooks/useNow";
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
  if (me === undefined) return <p className="text-sm text-zinc-500 dark:text-zinc-400">Loading...</p>;
  if (me?.role !== "admin") return <EmptyState>This page is for admins.</EmptyState>;
  return (
    <>
      <PageTitle title="Admin" subtitle="Moderate listings, review loans and mark Trusted Lenders." />
      <div className="flex flex-col gap-10">
        <Automation />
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
        <p className="text-sm text-zinc-500 dark:text-zinc-400">Loading...</p>
      ) : loans.length === 0 ? (
        <EmptyState>No loans yet.</EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
          <table className="w-full text-left text-sm">
            <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400">
              <tr>
                <th className="px-3 py-2 font-medium">Tool</th>
                <th className="px-3 py-2 font-medium">Lender</th>
                <th className="px-3 py-2 font-medium">Borrower</th>
                <th className="px-3 py-2 font-medium">Dates</th>
                <th className="px-3 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {loans.map((loan) => (
                <tr key={loan._id}>
                  <td className="px-3 py-2">{loan.toolName}</td>
                  <td className="px-3 py-2">{loan.lenderName}</td>
                  <td className="px-3 py-2">{loan.borrowerName}</td>
                  <td className="px-3 py-2">{formatRange(loan.startDate, loan.dueDate)}</td>
                  <td className="px-3 py-2"><LoanState loan={loan} /></td>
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
        <p className="text-sm text-zinc-500 dark:text-zinc-400">Loading...</p>
      ) : (
        <ul className="divide-y divide-zinc-200 dark:divide-zinc-800 rounded-lg border border-zinc-200 dark:border-zinc-800">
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
        <p className="text-sm text-zinc-500 dark:text-zinc-400">Loading...</p>
      ) : tools.length === 0 ? (
        <EmptyState>No listings.</EmptyState>
      ) : (
        <ul className="divide-y divide-zinc-200 dark:divide-zinc-800 rounded-lg border border-zinc-200 dark:border-zinc-800">
          {tools.map((tool) => (
            <li key={tool._id} className="flex items-center justify-between px-4 py-2 text-sm">
              <span>
                {tool.name} <span className="text-zinc-500 dark:text-zinc-400">by {tool.isMine ? "you" : tool.owner.name}</span>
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

const KIND_LABELS = {
  request_notification: "Request notification",
  overdue_reminder: "Overdue reminder",
} as const;

/**
 * Failures must never be silent: every notification with its status and last
 * error, failed n8n runs reported by the error workflow, and a way to retry.
 */
function Automation() {
  const overview = useQuery(api.automation.adminOverview);
  const retry = useMutation(api.automation.adminRetry);
  const now = useNow();
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<Id<"automationEvents"> | null>(null);

  async function retryEvent(eventId: Id<"automationEvents">) {
    setError(null);
    try {
      await retry({ eventId });
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (overview === undefined) return <p className="text-sm text-zinc-500 dark:text-zinc-400">Loading...</p>;
  const failedCount = overview.events.filter((e) => e.status === "failed").length;

  return (
    <section>
      <h2 className="mb-1 font-medium">Automation</h2>
      <p className="mb-3 text-sm text-zinc-500 dark:text-zinc-400">
        Notifications sent through n8n.{" "}
        {failedCount > 0 ? (
          <span className="text-red-700 dark:text-red-400">{failedCount} failed and need attention.</span>
        ) : (
          "Nothing has failed."
        )}
      </p>
      <ErrorText message={error} />
      {overview.events.length === 0 ? (
        <EmptyState>No notifications yet.</EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
          <table className="w-full text-left text-sm">
            <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400">
              <tr>
                <th className="px-3 py-2 font-medium">Type</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Attempts</th>
                <th className="px-3 py-2 font-medium">Last error</th>
                <th className="px-3 py-2 font-medium">Timing</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {overview.events.map((event) => (
                <tr key={event._id}>
                  <td className="px-3 py-2">{KIND_LABELS[event.kind]}</td>
                  <td className="px-3 py-2"><AutomationStatus status={event.status} /></td>
                  <td className="px-3 py-2">{event.attempts}</td>
                  <td className="max-w-xs px-3 py-2 text-zinc-600 dark:text-zinc-400">
                    {event.lastError && (
                      <button
                        type="button"
                        className={`w-full text-left ${
                          expandedId === event._id ? "whitespace-pre-wrap break-all" : "truncate"
                        }`}
                        aria-expanded={expandedId === event._id}
                        title={expandedId === event._id ? "Click to collapse" : "Click to show the full error"}
                        onClick={() => setExpandedId(expandedId === event._id ? null : event._id)}
                      >
                        {event.lastError}
                      </button>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-zinc-600 dark:text-zinc-400">
                    <EventTiming event={event} now={now} />
                  </td>
                  <td className="px-3 py-2 text-right">
                    {event.kind === "request_notification" &&
                      (event.status === "failed" || event.status === "queued") && (
                        <button
                          className={`${secondaryButtonClass} whitespace-nowrap`}
                          onClick={() => retryEvent(event._id)}
                        >
                          {event.status === "failed" ? "Retry" : "Retry now"}
                        </button>
                      )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {overview.failures.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-2 text-sm font-medium">Failed n8n runs</h3>
          <ul className="divide-y divide-zinc-200 dark:divide-zinc-800 rounded-lg border border-red-200 dark:border-red-900 bg-red-50/40 dark:bg-red-950/30">
            {overview.failures.map((failure) => (
              <li key={failure._id} className="px-4 py-2 text-sm">
                <span className="font-medium">{failure.workflow}</span>
                <span className="text-zinc-500 dark:text-zinc-400"> · {failure.node} · {timeAgo(failure.at)} · execution {failure.executionId}</span>
                <p className="text-zinc-700 dark:text-zinc-300">{failure.message}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

type EventRow = {
  status: "queued" | "claimed" | "sent" | "failed";
  createdAt: number;
  sentAt: number | null;
  lastAttemptAt: number | null;
  nextAttemptAt: number | null;
};

/** What happened last and what happens next, so a stuck event is obvious. */
function EventTiming({ event, now }: { event: EventRow; now: number }) {
  const lines: string[] = [];
  if (event.status === "sent" && event.sentAt) lines.push(`Sent ${timeAgo(event.sentAt, now)}`);
  else if (event.lastAttemptAt) lines.push(`Tried ${timeAgo(event.lastAttemptAt, now)}`);
  else lines.push(`Created ${timeAgo(event.createdAt, now)}`);
  if (event.status === "queued" && event.nextAttemptAt) {
    lines.push(event.nextAttemptAt > now ? `Next try ${timeAgo(event.nextAttemptAt, now)}` : "Trying now");
  }
  return (
    <>
      {lines.map((line, i) => (
        <span key={line} className={i === 0 ? "block" : "block text-xs text-zinc-500 dark:text-zinc-500"}>
          {line}
        </span>
      ))}
    </>
  );
}

/** Same wording as the request lists: booked, on loan, overdue or returned. */
function LoanState({ loan }: { loan: { status: "active" | "returned"; startDate: string; dueDate: string } }) {
  const state = requestState("approved", loan, loan.startDate, localToday());
  return <Badge tone={state.tone}>{state.label}</Badge>;
}

function AutomationStatus({ status }: { status: "queued" | "claimed" | "sent" | "failed" }) {
  const tone = { queued: "amber", claimed: "blue", sent: "green", failed: "red" } as const;
  return <Badge tone={tone[status]}>{status[0].toUpperCase() + status.slice(1)}</Badge>;
}
