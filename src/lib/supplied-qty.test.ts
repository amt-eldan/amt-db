import { describe, expect, it } from "vitest";
import { isFullySupplied, isPartlySupplied, missingQty } from "./supplied-qty";
import { lineQuantitiesInput } from "./validation";

describe("supplied quantity", () => {
  it("counts what is still missing", () => {
    expect(missingQty({ qty: "100", qtySupplied: "40" })).toBe(60);
    expect(missingQty({ qty: "0.3", qtySupplied: "0.1" })).toBe(0.2);
    expect(missingQty({ qty: "100", qtySupplied: "120" })).toBe(0);
  });

  it("says nothing when either side is unknown", () => {
    expect(missingQty({ qty: "100", qtySupplied: null })).toBeNull();
    expect(missingQty({ qty: null, qtySupplied: "40" })).toBeNull();
    expect(isFullySupplied({ qty: "100", qtySupplied: null })).toBe(false);
  });

  it("tells partial from none and from all", () => {
    expect(isPartlySupplied({ qty: "100", qtySupplied: "0" })).toBe(false);
    expect(isPartlySupplied({ qty: "100", qtySupplied: "40" })).toBe(true);
    expect(isPartlySupplied({ qty: "100", qtySupplied: "100" })).toBe(false);
    expect(isFullySupplied({ qty: "100", qtySupplied: "100" })).toBe(true);
  });
});

describe("lineQuantitiesInput", () => {
  const parse = (qtySupplied: string) =>
    lineQuantitiesInput.safeParse({ lineId: 1, qty: "1,000", qtySupplied });

  it("accepts quantities and an empty field", () => {
    expect(parse("40").data).toEqual({ lineId: 1, qty: "1000", qtySupplied: "40" });
    expect(parse(" ").data?.qtySupplied).toBeNull();
  });

  it("rejects what is not a quantity instead of saving it as empty", () => {
    for (const bad of ["-5", "abc", "40 מתוך 100"]) expect(parse(bad).success).toBe(false);
  });
});
