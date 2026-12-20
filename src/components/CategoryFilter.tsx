"use client";

// One-click category filter. Six categories fit on screen, so they are shown
// as toggle buttons rather than hidden in a dropdown.
import { CATEGORIES, CATEGORY_LABELS, type ToolCategory } from "@/lib/labels";

const base = "rounded-full border px-3 py-1 text-sm transition-colors";
const selected = "border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900";
const idle =
  "border-zinc-300 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800";

export function CategoryFilter({
  value,
  onChange,
}: {
  value: ToolCategory | "";
  onChange: (value: ToolCategory | "") => void;
}) {
  const options: { value: ToolCategory | ""; label: string }[] = [
    { value: "", label: "All" },
    ...CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] })),
  ];
  return (
    <div role="group" aria-label="Filter by category" className="flex flex-wrap gap-2">
      {options.map((option) => (
        <button
          key={option.value || "all"}
          type="button"
          aria-pressed={value === option.value}
          className={`${base} ${value === option.value ? selected : idle}`}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
