import { describe, expect, it } from "vitest";
import { memberStatus } from "./agencyAvailability";
import { experienceFromDate, toHundredths } from "./agencyStaff";

describe("текущая доступность команды", () => {
  const day = "2026-12-10";
  const evening = { day, start: 1320, end: 1560 };
  it("отличает принятое мероприятие в этот день от занятости сейчас", () => {
    const justBefore = Date.parse("2026-12-10T18:59:59Z");
    expect(memberStatus([], [evening], justBefore)).toMatchObject({ status: "booked", current: false, conflict: false });
    expect(memberStatus([], [evening], justBefore + 1000)).toMatchObject({ status: "booked", current: true });
    expect(memberStatus([], [evening], Date.parse("2026-12-10T23:00:00Z"))).toMatchObject({ status: "booked", current: false });
    expect(memberStatus([], [evening], Date.parse("2026-12-11T21:00:00Z"))).toMatchObject({ status: "unknown" });
  });

  it("учитывает вчерашний интервал после московской полуночи и пересечение с личным временем", () => {
    const now = Date.parse("2026-12-10T22:00:00Z");
    const tomorrow = { day: "2026-12-11", start: 60, end: 90 };
    expect(memberStatus([{ ...tomorrow, kind: "busy" }], [], now).status).toBe("busy");
    expect(memberStatus([{ ...tomorrow, kind: "free" }], [], now).status).toBe("free");
    expect(memberStatus([{ ...tomorrow, kind: "busy" }], [evening], now)).toMatchObject({ status: "booked", current: true, conflict: true });
    expect(memberStatus([{ ...tomorrow, start: 120, end: 180, kind: "busy" }], [evening], now).conflict).toBe(false);
  });

  it("назначение до подтверждения резервирует время и отдельно видно в дневном списке", () => {
    const now = Date.parse("2026-12-10T12:00:00Z");
    const personal = [{ day, start: 0, end: 1440, kind: "free" as const }];
    expect(memberStatus(personal, [], now, [evening])).toMatchObject({ status: "free", reservedNow: false, reservations: [evening] });
    expect(memberStatus(personal, [], Date.parse("2026-12-10T19:00:00Z"), [evening])).toMatchObject({
      status: "busy", current: false, reservedNow: true, reservations: [evening], events: [],
    });
    expect(memberStatus(personal, [], Date.parse("2026-12-10T23:00:00Z"), [evening])).toMatchObject({ reservedNow: false, reservations: [] });
  });

  it("принятое событие сегодня не скрывает личную недоступность в другой части дня", () => {
    const now = Date.parse("2026-12-10T12:00:00Z");
    expect(memberStatus([{ day, start: 0, end: 1200, kind: "busy" }], [evening], now)).toMatchObject({
      status: "booked", current: false, availabilityNow: "busy", conflict: false, currentBlock: { day, start: 0, end: 1200, kind: "busy" },
    });
  });
});

it("кадровые формы — точные копейки, явный ноль и границы года и трёх лет", () => {
  expect(toHundredths("4000,01")).toBe(400001);
  expect(toHundredths("0")).toBe(0);
  expect(toHundredths("")).toBeNull();
  expect(toHundredths("0.001")).toBeNull();
  expect(experienceFromDate(null, "2026-12-10")).toBeNull();
  expect(experienceFromDate("2025-12-11", "2026-12-10")).toBe("underOne");
  expect(experienceFromDate("2025-12-10", "2026-12-10")).toBe("oneToThree");
  expect(experienceFromDate("2023-12-10", "2026-12-10")).toBe("threePlus");
});
