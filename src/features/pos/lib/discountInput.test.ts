import { describe, expect, it } from "vitest";
import { formatDiscountPercent, parseDiscount } from "./discountInput";

describe("parseDiscount", () => {
  it("reads percentages with or without % and rounds down to stay within a limit", () => {
    expect(parseDiscount("", 100_000)).toBe(0);
    expect(parseDiscount("5", 100_000)).toBe(5_000);
    expect(parseDiscount("5%", 100_000)).toBe(5_000);
    expect(parseDiscount("20", 100_000)).toBe(20_000);
    expect(parseDiscount("50", 100_000)).toBe(50_000);
    expect(parseDiscount("5 %", 60_011)).toBe(3_000);
    expect(parseDiscount("2.5", 10_000)).toBe(250);
    expect(parseDiscount("2.5%", 10_000)).toBe(250);
    expect(parseDiscount("100%", 4_321)).toBe(4_321);
  });

  it("rejects nonsense or percentages above 100", () => {
    expect(parseDiscount("101", 1_000)).toBeNull();
    expect(parseDiscount("101%", 1_000)).toBeNull();
    expect(parseDiscount("abc", 1_000)).toBeNull();
    expect(parseDiscount("-5", 1_000)).toBeNull();
  });
});

describe("formatDiscountPercent", () => {
  it("formats stored discount amounts back to percentage inputs", () => {
    expect(formatDiscountPercent(0, 100_000)).toBe("");
    expect(formatDiscountPercent(5_000, 100_000)).toBe("5");
    expect(formatDiscountPercent(250, 10_000)).toBe("2.5");
    expect(formatDiscountPercent(3_000, 60_011)).toBe("5");
  });
});
