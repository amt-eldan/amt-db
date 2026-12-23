import { describe, expect, it } from "vitest";
import type { CourierLineOption, CourierShipment } from "./courier-match";
import { planRecompute, type RecomputeInvoice } from "./courier-recompute";

const line = (lineId: number, over: Partial<CourierLineOption> = {}): CourierLineOption => ({
  lineId,
  orderNumber: "1",
  customerName: "c",
  pn: null,
  poNumber: null,
  supplier: null,
  bol: "B1",
  shippingCost: "50.00",
  orderDate: null,
  isOpen: true,
  qty: "1",
  unitPrice: "100",
  buyPrice: null,
  ...over,
});
/** One line's half of a waybill billed 100.00: 80 VAT + 20 clearance. */
const half = (lineId: number): CourierShipment => ({
  bol: "B1",
  reference: null,
  customsDeclaration: null,
  shipper: null,
  shipmentDate: null,
  description: null,
  amount: "50.00",
  charges: [
    { label: 'מע"מ מהצהרת יבוא', amount: "40.00", kind: "tax" },
    { label: "שירות שחרור ממכס", amount: "10.00", kind: "service" },
  ],
  lineId,
  matchedBy: "bol",
});
const invoice = (over: Partial<RecomputeInvoice> = {}): RecomputeInvoice => ({
  id: 7,
  courier: "DHL",
  invoiceNumber: "X",
  currency: "ILS",
  shipments: [half(1), half(2)],
  ...over,
});
const allocations = [1, 2].map((lineId) => ({ invoiceId: 7, lineId, amount: "50.00" }));
const lines = [line(1), line(2, { unitPrice: "300" })];

describe("planRecompute", () => {
  it("takes the VAT out and splits what is left by value", () => {
    const plan = planRecompute([invoice()], allocations, lines);
    expect(plan).toMatchObject({ before: 100, after: 20, skipped: [] });
    expect(plan.changes[0].allocations.map((a) => a.amount)).toEqual(["5.00", "15.00"]);
  });

  it("has nothing left to do the second time", () => {
    const [done] = planRecompute([invoice()], allocations, lines).changes;
    const again = planRecompute(
      [invoice({ shipments: done.shipments })],
      done.allocations.map((a) => ({ ...a, invoiceId: 7 })),
      [line(1, { shippingCost: "5" }), line(2, { unitPrice: "300", shippingCost: "15" })],
    );
    expect(again).toEqual({ changes: [], skipped: [], before: 0, after: 0 });
  });

  it("leaves a cost typed by hand alone, and says so", () => {
    const plan = planRecompute([invoice()], allocations, [line(1, { shippingCost: "33" }), lines[1]]);
    expect(plan.changes).toEqual([]);
    expect(plan.skipped[0].reason).toBe("manual-cost");
  });

  it("reports what it cannot recompute", () => {
    const reasonOf = (inv: RecomputeInvoice) =>
      planRecompute([inv], allocations, lines).skipped[0].reason;
    expect(reasonOf(invoice({ currency: "USD" }))).toBe("currency");
    expect(reasonOf(invoice({ shipments: [] }))).toBe("no-breakdown");
    expect(reasonOf(invoice({ shipments: [half(1)] }))).toBe("lines-differ");
  });

  it("ignores an invoice with no lines, which costs nobody anything", () => {
    expect(planRecompute([invoice()], [], lines).skipped).toEqual([]);
  });
});
