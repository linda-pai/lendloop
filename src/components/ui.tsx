import type { ReactNode } from "react";

export const buttonClass =
  "rounded-md bg-zinc-900 dark:bg-zinc-100 px-3 py-1.5 text-sm font-medium text-white dark:text-zinc-900 hover:bg-zinc-700 dark:hover:bg-zinc-300 disabled:opacity-50";
export const secondaryButtonClass =
  "rounded-md border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-sm font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50";
export const dangerButtonClass =
  "rounded-md border border-red-300 dark:border-red-800 px-3 py-1.5 text-sm font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950 disabled:opacity-50";
export const inputClass =
  "w-full rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 py-1.5 text-sm focus:border-zinc-500 dark:focus:border-zinc-400 focus:outline-none";

const badgeTones = {
  gray: "bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300",
  green: "bg-green-100 dark:bg-green-900/40 text-green-800 dark:text-green-300",
  amber: "bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300",
  red: "bg-red-100 dark:bg-red-900/40 text-red-800 dark:text-red-300",
  blue: "bg-blue-100 dark:bg-blue-900/40 text-blue-800 dark:text-blue-300",
} as const;

export function Badge({ tone = "gray", children }: { tone?: keyof typeof badgeTones; children: ReactNode }) {
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${badgeTones[tone]}`}>
      {children}
    </span>
  );
}

const statusTones: Record<string, keyof typeof badgeTones> = {
  pending: "amber",
  approved: "green",
  declined: "red",
  cancelled: "gray",
  active: "blue",
  returned: "gray",
};

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={statusTones[status] ?? "gray"}>{status[0].toUpperCase() + status.slice(1)}</Badge>;
}

export function ErrorText({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-sm text-red-700 dark:text-red-400">
      {message}
    </p>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 p-6 text-center text-sm text-zinc-500 dark:text-zinc-400">{children}</p>;
}

export function PageTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="mb-6">
      <h1 className="text-xl font-semibold">{title}</h1>
      {subtitle && <p className="text-sm text-zinc-500 dark:text-zinc-400">{subtitle}</p>}
    </div>
  );
}
