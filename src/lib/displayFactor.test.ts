import { describe, expect, it } from "vitest";
import { applyDisplayFactor, scaleDisplayInt } from "./displayFactor";

describe("applyDisplayFactor", () => {
  it("returns the original value unchanged for Owner and Support roles", () => {
    expect(applyDisplayFactor(1000, 50, "Owner")).toBe(1000);
    expect(applyDisplayFactor(1000, 0, "Support")).toBe(1000);
    expect(applyDisplayFactor(1234.56, 25, "OWNER")).toBe(1234.56);
    expect(applyDisplayFactor(1234.56, 25, "SUPPORT")).toBe(1234.56);
  });

  it("scales the value by the percentage for other roles", () => {
    expect(applyDisplayFactor(1000, 50, "Manager")).toBe(500);
    expect(applyDisplayFactor(1000, 75, "Admin")).toBe(750);
    expect(applyDisplayFactor(200, 10, "Cashier")).toBe(20);
    expect(applyDisplayFactor(25, 50, "Supervisor")).toBe(12.5);
    expect(applyDisplayFactor(1000, 0, "Employee")).toBe(0);
    expect(applyDisplayFactor(1000, 100, "Manager")).toBe(1000);
  });

  it("scales the value when role is null or undefined", () => {
    expect(applyDisplayFactor(400, 25, null)).toBe(100);
    expect(applyDisplayFactor(400, 25, undefined)).toBe(100);
  });

  it("clamps percentage outside 0–100 and handles non-finite inputs", () => {
    expect(applyDisplayFactor(500, -20, "Manager")).toBe(0);
    expect(applyDisplayFactor(500, 150, "Manager")).toBe(500);
    expect(applyDisplayFactor(500, Number.NaN, "Manager")).toBe(500);
    expect(applyDisplayFactor(Number.NaN, 50, "Manager")).toBeNaN();
    expect(applyDisplayFactor(-100, 0, "Manager")).toBe(0);
  });

  it("scaleDisplayInt rounds scaled values to integers for non-owner roles", () => {
    expect(scaleDisplayInt(105, 50, "Manager")).toBe(53);
    expect(scaleDisplayInt(105, 50, "Owner")).toBe(105);
    expect(scaleDisplayInt(Number.NaN, 50, "Manager")).toBeNaN();
  });
});
