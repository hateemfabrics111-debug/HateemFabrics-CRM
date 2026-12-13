import { describe, expect, it } from "vitest";
import { businessDate, formatMeters, formatPkr, parseMeters, parsePkr } from "./format";

describe("format", () => {
  it("parses meters to integer mm", () => {
    expect(parseMeters("50")).toBe(50000);
    expect(parseMeters("2.5")).toBe(2500);
    expect(parseMeters("0.001")).toBe(1);
    expect(parseMeters("1.0001")).toBeNull();
    expect(parseMeters("-1")).toBeNull();
    expect(parseMeters("abc")).toBeNull();
  });
  it("parses PKR to integer paisa", () => {
    expect(parsePkr("20,000")).toBe(2000000);
    expect(parsePkr("1500.5")).toBe(150050);
    expect(parsePkr("1.234")).toBeNull();
  });
  it("formats", () => {
    expect(formatMeters(47000)).toBe("47.000");
    expect(formatMeters(-2500)).toBe("-2.500");
    expect(formatPkr(120000)).toBe("PKR 1,200.00");
  });
  it("uses Karachi business date", () => {
    // 20:00 UTC on 14 Dec = 01:00 on 15 Dec in Karachi (UTC+5)
    expect(businessDate(new Date("2026-12-14T20:00:00Z"))).toBe("2026-12-15");
  });
});
