import { fail } from "./errors";

export const MAX_LOAN_DAYS = 30;

/** Trims input and enforces length limits. Server-side, so the UI can't skip it. */
export function cleanText(
  value: string,
  field: string,
  { min = 1, max }: { min?: number; max: number },
): string {
  const trimmed = value.trim();
  if (trimmed.length < min) fail("INVALID_INPUT", `${field} is required`);
  if (trimmed.length > max) fail("INVALID_INPUT", `${field} must be at most ${max} characters`);
  return trimmed;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** "YYYY-MM-DD" that is also a real calendar date (rejects 2026-02-30). */
export function assertIsoDate(value: string, field: string): string {
  if (!ISO_DATE.test(value)) fail("INVALID_INPUT", `${field} must be YYYY-MM-DD`);
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    fail("INVALID_INPUT", `${field} is not a real date`);
  }
  return value;
}

export function utcDateString(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Inclusive day ranges. String comparison works because the format is fixed. */
export function rangesOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string) {
  return aStart <= bEnd && bStart <= aEnd;
}

/**
 * Validates a requested borrowing period. `nowMs` comes from the mutation
 * (Date.now() is allowed in mutations, not in queries).
 */
export function validateLoanRange(startDate: string, endDate: string, nowMs: number) {
  assertIsoDate(startDate, "Start date");
  assertIsoDate(endDate, "End date");
  if (endDate < startDate) fail("INVALID_INPUT", "End date must be on or after the start date");
  // Clients send their local calendar date. One day of slack keeps users west
  // of UTC from being rejected late in their evening.
  if (startDate < addDays(utcDateString(nowMs), -1)) {
    fail("INVALID_INPUT", "Start date is in the past");
  }
  if (endDate > addDays(startDate, MAX_LOAN_DAYS - 1)) {
    fail("INVALID_INPUT", `A loan can last at most ${MAX_LOAN_DAYS} days`);
  }
}

/** Whether a client-supplied "today" is within a day of the server's UTC date. */
export function isPlausibleToday(today: string, nowMs: number): boolean {
  const utc = utcDateString(nowMs);
  return today >= addDays(utc, -1) && today <= addDays(utc, 1);
}
