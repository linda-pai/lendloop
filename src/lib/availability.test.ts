import { describe, expect, test } from "vitest";
import { availabilityOn, conflictWith, firstFreeRange, requestState } from "./availability";

const today = "2026-12-20";

describe("availabilityOn", () => {
  test("no bookings: available", () => {
    expect(availabilityOn([], today)).toEqual({ label: "Available", tone: "green", detail: null });
  });

  test("a loan that starts later does not make the tool unavailable now", () => {
    expect(availabilityOn([{ startDate: "2026-12-28", dueDate: "2026-12-30" }], today)).toMatchObject({
      label: "Available",
      detail: "Booked 2026-12-28 to 2026-12-30",
    });
  });

  test("a loan that covers today: on loan until its due date", () => {
    expect(availabilityOn([{ startDate: "2026-12-18", dueDate: "2026-12-20" }], today)).toMatchObject({
      label: "On loan",
      detail: "Back 2026-12-20",
    });
  });

  test("a loan past its due date and not returned: overdue", () => {
    expect(availabilityOn([{ startDate: "2026-12-10", dueDate: "2026-12-19" }], today)).toMatchObject({
      label: "Overdue",
      tone: "red",
    });
  });

  test("several upcoming bookings: the next one, plus a count", () => {
    const bookings = [
      { startDate: "2026-12-22", dueDate: "2026-12-23" },
      { startDate: "2027-01-02", dueDate: "2027-01-04" },
    ];
    expect(availabilityOn(bookings, today).detail).toBe("Booked 2026-12-22 to 2026-12-23 (+1 more)");
  });
});

describe("request form dates", () => {
  const booked = [
    { startDate: "2026-12-20", dueDate: "2026-12-22" },
    { startDate: "2026-12-24", dueDate: "2026-12-26" },
  ];

  test("conflictWith finds an overlapping booking, ends included", () => {
    expect(conflictWith(booked, "2026-12-22", "2026-12-23")).toEqual(booked[0]);
    expect(conflictWith(booked, "2026-12-23", "2026-12-23")).toBeNull();
  });

  test("firstFreeRange skips past bookings until the whole range fits", () => {
    // 23 to 25 would hit the second booking, so the first free 3 days are 27 to 29.
    expect(firstFreeRange(booked, today, 3)).toEqual({ startDate: "2026-12-27", endDate: "2026-12-29" });
    expect(firstFreeRange(booked, today, 1)).toEqual({ startDate: "2026-12-23", endDate: "2026-12-23" });
    expect(firstFreeRange([], today, 3)).toEqual({ startDate: "2026-12-20", endDate: "2026-12-22" });
  });
});

describe("requestState", () => {
  const loan = (dueDate: string) => ({ status: "active" as const, dueDate });

  test("an approved loan reads as booked, on loan or overdue depending on today", () => {
    expect(requestState("approved", loan("2026-12-30"), "2026-12-28", today).label).toBe("Booked");
    expect(requestState("approved", loan("2026-12-22"), "2026-12-20", today).label).toBe("On loan");
    expect(requestState("approved", loan("2026-12-19"), "2026-12-15", today).label).toBe("Overdue");
  });

  test("a returned loan reads as returned, whatever its dates", () => {
    expect(requestState("approved", { status: "returned", dueDate: "2026-12-19" }, "2026-12-15", today).label).toBe(
      "Returned",
    );
  });

  test("undecided and closed requests keep their own label", () => {
    expect(requestState("pending", null, "2026-12-28", today).label).toBe("Pending");
    expect(requestState("declined", null, "2026-12-28", today).label).toBe("Declined");
    expect(requestState("cancelled", null, "2026-12-28", today).label).toBe("Cancelled");
  });
});
