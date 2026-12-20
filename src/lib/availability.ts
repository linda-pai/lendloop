import { addDaysLocal, formatRange } from "./dates";

export type Booking = { startDate: string; dueDate: string };

export type Availability = {
  label: "Available" | "On loan" | "Overdue";
  tone: "green" | "amber" | "red";
  detail: string | null;
};

/**
 * What a tool's approved loans mean today. `bookings` are earliest first and
 * all still active (not returned).
 */
export function availabilityOn(bookings: Booking[], today: string): Availability {
  const current = bookings.find((b) => b.startDate <= today);
  if (current) {
    return current.dueDate < today
      ? { label: "Overdue", tone: "red", detail: `Was due back ${current.dueDate}` }
      : { label: "On loan", tone: "amber", detail: `Back ${current.dueDate}` };
  }
  const next = bookings[0];
  if (!next) return { label: "Available", tone: "green", detail: null };
  const more = bookings.length > 1 ? ` (+${bookings.length - 1} more)` : "";
  return { label: "Available", tone: "green", detail: `Booked ${formatRange(next.startDate, next.dueDate)}${more}` };
}

/** The first booking that overlaps the range, if any. Dates are inclusive. */
export function conflictWith(bookings: Booking[], startDate: string, endDate: string): Booking | null {
  return bookings.find((b) => startDate <= b.dueDate && b.startDate <= endDate) ?? null;
}

/**
 * The earliest range of `days` days, starting no earlier than `from`, that
 * misses every booking. Used as the request form's default.
 */
export function firstFreeRange(bookings: Booking[], from: string, days: number) {
  let startDate = from;
  for (;;) {
    const endDate = addDaysLocal(startDate, days - 1);
    const clash = conflictWith(bookings, startDate, endDate);
    if (!clash) return { startDate, endDate };
    startDate = addDaysLocal(clash.dueDate, 1);
  }
}
