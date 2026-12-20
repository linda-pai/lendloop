"use client";

import { Badge } from "@/components/ui";
import { availabilityOn, type Booking } from "@/lib/availability";
import { localToday } from "@/lib/dates";

/** "On loan · Back 2026-12-24", "Available · Booked 2026-12-28 to 2026-12-30". */
export function AvailabilityBadge({ bookings }: { bookings: Booking[] }) {
  const { label, tone, detail } = availabilityOn(bookings, localToday());
  return (
    <span className="flex flex-col items-end gap-0.5 text-right">
      <Badge tone={tone}>{label}</Badge>
      {detail && <span className="text-xs text-zinc-500 dark:text-zinc-400">{detail}</span>}
    </span>
  );
}
