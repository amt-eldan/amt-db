import { describe, expect, it } from "vitest";
import {
  decideLinePrice,
  documentIssue,
  isProvisionalPrice,
  priceOwner,
  type OwnedPrice,
  type PriceDoc,
  type PriceLine,
} from "./purchase-price";

const PO = "4500012345";

const line = (over: Partial<PriceLine> = {}): PriceLine => ({
  id: 1, poNumber: PO, pn: "ABC-1", sku: null, qty: "10", poQty: null, ...over,
});
const item = (over: Partial<PriceDoc["items"][number]> = {}) => ({
  poNumber: PO, pn: "ABC-1", sku: null, qty: 10, unitPrice: 2, lineTotal: null, ...over,
});
let nextId = 1;
const doc = (over: Partial<PriceDoc> = {}): PriceDoc => ({
  id: nextId++, docType: "invoice", docNumber: `INV-${nextId}`, docDate: "2026-12-10",
  currency: "USD", items: [item()], charges: [], totalBeforeVat: null, ...over,
});
const decide = (docs: PriceDoc[], l = line(), all = [l]) => {
  const d = decideLinePrice(l, docs, all);
  if (d.kind !== "price") throw new Error(`expected a price, got ${JSON.stringify(d)}`);
  return d;
};

describe("which document governs", () => {
  it("takes the invoice over a pro-forma sent after it", () => {
    const d = decide([
      doc({ docDate: "2026-12-05" }),
      doc({ docType: "proforma", docDate: "2026-12-20", items: [item({ unitPrice: 9 })] }),
    ]);
    expect(d.docType).toBe("invoice");
    expect(d.parts[0].unitPrice).toBe(2);
  });

  it("goes pro-forma, confirmation, purchase order when there is no invoice", () => {
    const po = doc({ docType: "purchase_order" });
    const confirmation = doc({ docType: "order_confirmation" });
    const proforma = doc({ docType: "proforma" });
    expect(decide([po, confirmation, proforma]).docType).toBe("proforma");
    expect(decide([po, confirmation]).docType).toBe("order_confirmation");
    expect(decide([po]).docType).toBe("purchase_order");
  });

  it("takes the latest date within a type", () => {
    const d = decide([
      doc({ docType: "proforma", docDate: "2026-12-12", items: [item({ unitPrice: 3 })] }),
      doc({ docType: "proforma", docDate: "2026-12-02", items: [item({ unitPrice: 4 })] }),
    ]);
    expect(d.parts.map((p) => p.unitPrice)).toEqual([3]);
  });

  it("matches by purchase order and part number, ignoring separators", () => {
    expect(decide([doc({ items: [item({ poNumber: "PO-4500012345", pn: "abc 1" })] })]).kind).toBe("price");
    expect(decideLinePrice(line(), [doc({ items: [item({ poNumber: "999999" })] })], [line()]).kind).toBe("none");
    expect(decideLinePrice(line(), [doc({ items: [item({ pn: "XYZ" })] })], [line()]).kind).toBe("none");
  });
});

describe("several invoices", () => {
  const first = doc({ items: [item({ qty: 4, unitPrice: 2 })] });
  const second = doc({ items: [item({ qty: 6, unitPrice: 3 })], docDate: "2026-12-15" });

  it("keeps every partial invoice, for a quantity-weighted average", () => {
    expect(decide([first, second]).parts.map((p) => p.qty).sort()).toEqual([4, 6]);
  });

  it("counts a re-issued invoice once, as re-issued", () => {
    const d = decide([doc({ docNumber: "7", docDate: "2026-12-01" }), doc({ docNumber: "7", docDate: "2026-12-03", items: [item({ unitPrice: 5 })] })]);
    expect(d.parts.map((p) => p.unitPrice)).toEqual([5]);
  });

  it("does not average more than was ordered — one may replace the other", () => {
    expect(decideLinePrice(line(), [doc(), doc()], [line()]).kind).toBe("unclear");
  });

  it("does not average around an invoice it could not read", () => {
    expect(decideLinePrice(line(), [first, doc({ currency: "???" })], [line()]).kind).toBe("unclear");
  });
});

describe("charges", () => {
  const instrument = item({ pn: "BIG-9", qty: 1, unitPrice: 5000 });
  const connectors = item({ qty: 1000, unitPrice: 1 });

  it("adds fees to the unit price by value, not by quantity", () => {
    const d = decide([doc({ items: [connectors, instrument], charges: [{ kind: "other", label: "fee", amount: 60 }] })]);
    expect(d.parts[0].unitPrice).toBeCloseTo(1.01, 10);
    expect(d.parts[0].basePrice).toBe(1);
    expect(d.parts[0].shipping).toBe(0);
  });

  it("keeps shipping out of the unit price", () => {
    const l = line({ qty: "1000" });
    const d = decide([doc({ items: [connectors, instrument], charges: [{ kind: "shipping", label: null, amount: 60 }] })], l);
    expect(d.parts[0].unitPrice).toBe(1);
    expect(d.parts[0].shipping).toBeCloseTo(10, 10);
  });

  it("splits shipping between two customers' lines by quantity", () => {
    const a = line({ id: 1, qty: "3" });
    const b = line({ id: 2, qty: "7" });
    const docs = [doc({ charges: [{ kind: "shipping", label: null, amount: 50 }] })];
    expect(decide(docs, a, [a, b]).parts[0].shipping).toBeCloseTo(15, 10);
    expect(decide(docs, b, [a, b]).parts[0].shipping).toBeCloseTo(35, 10);
  });
});

describe("documentIssue", () => {
  it("passes a document that adds up", () => {
    expect(documentIssue(doc({ items: [item({ lineTotal: 20 })], charges: [{ kind: "shipping", label: null, amount: 5 }], totalBeforeVat: 25 }))).toBeNull();
  });
  it("catches a price per hundred read as a price per unit", () => {
    expect(documentIssue(doc({ items: [item({ unitPrice: 200, lineTotal: 20 })] }))).toContain("סכום השורה");
  });
  it("catches a charge that was missed", () => {
    expect(documentIssue(doc({ totalBeforeVat: 45 }))).toContain('לפני מע"מ');
  });
  it("refuses credit notes, unknown currencies and unreadable figures", () => {
    expect(documentIssue(doc({ docType: "credit_note" }))).toContain("זיכוי");
    expect(documentIssue(doc({ currency: "CNY" }))).toContain("CNY");
    expect(documentIssue(doc({ items: [item({ unitPrice: null })] }))).toContain("מחיר");
    expect(documentIssue(doc({ items: [item({ qty: null })], charges: [{ kind: "other", label: null, amount: 1 }] }))).toContain("כמות");
  });
});

describe("priceOwner", () => {
  const owned = (over: Partial<OwnedPrice> = {}): OwnedPrice => ({
    buyPrice: null, buyPriceForeign: null, buyCurrency: null, buyForeignSource: null,
    fxRateSource: null, poUnitCost: null, poCurrency: null, ...over,
  });
  const usd = { buyPriceForeign: "10", buyCurrency: "USD" };

  it("tells typed prices from documents, in any currency", () => {
    expect(priceOwner(owned())).toBe("none");
    expect(priceOwner(owned({ buyPrice: "30", fxRateSource: "manual" }))).toBe("manual");
    expect(priceOwner(owned({ ...usd, buyForeignSource: "manual" }))).toBe("manual");
    expect(priceOwner(owned({ ...usd, buyForeignSource: "document", buyPrice: "37", fxRateSource: "boi" }))).toBe("document");
    expect(priceOwner(owned({ buyPrice: "30", fxRateSource: "document" }))).toBe("document");
  });
  it("treats a price of unknown origin as a person's, unless the PO upload set it", () => {
    expect(priceOwner(owned(usd))).toBe("manual");
    expect(priceOwner(owned({ buyPrice: "30" }))).toBe("manual");
    expect(priceOwner(owned({ ...usd, poUnitCost: "10.0", poCurrency: "USD" }))).toBe("document");
  });
  it("a shekel price typed over a document's price is the person's", () => {
    expect(priceOwner(owned({ ...usd, buyForeignSource: "document", buyPrice: "40", fxRateSource: "manual" }))).toBe("manual");
  });
});

it("a conversion is provisional until an invoice dates it", () => {
  expect(isProvisionalPrice({ priceDocType: "proforma", fxRateSource: "boi" })).toBe(true);
  expect(isProvisionalPrice({ priceDocType: "invoice", fxRateSource: "boi" })).toBe(false);
  expect(isProvisionalPrice({ priceDocType: "proforma", fxRateSource: "document" })).toBe(false);
});
