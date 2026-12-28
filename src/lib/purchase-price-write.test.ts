import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";

// Against a real (in-process) Postgres built from the migrations: what matters here
// is what ends up on the line after one run, and that a second run changes nothing.
const { representativeRateOn, holder } = vi.hoisted(() => ({
  representativeRateOn: vi.fn(),
  holder: {} as { db: unknown },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("./fx-fetch", () => ({ representativeRateOn }));
vi.mock("@/lib/require-session", () => ({ requireSession: vi.fn() }));
vi.mock("@/db", () => ({
  get db() {
    return holder.db;
  },
}));

const client = new PGlite();
const db = drizzle(client, { schema });
holder.db = db;

const { recordPurchaseDocuments, refreshPurchasePrices, getPriceWorklist } = await import("./purchase-price-write");
const { purchaseDocumentInput } = await import("./validation");
const { setLineQuantities, updateLineFields } = await import("@/app/actions/orders");
const { writePurchaseOrderCosts } = await import("./po-write");

const PO = "4500012345";
const RATES: Record<string, number> = { USD: 3.5, EUR: 4, CHF: 4.2 };

beforeAll(async () => {
  for (const file of readdirSync("drizzle").filter((f) => f.endsWith(".sql")).sort()) {
    await client.exec(readFileSync(`drizzle/${file}`, "utf8"));
  }
});

beforeEach(async () => {
  await db.execute(
    sql`truncate order_lines, orders, customers, purchase_documents, mail_updates, audit_log, courier_invoices restart identity cascade`,
  );
  await db.insert(schema.customers).values({ name: "לקוח" });
  representativeRateOn.mockReset();
  representativeRateOn.mockImplementation(async (date: string, currency: string) => ({
    rate: String(RATES[currency] + (date >= "2026-12-20" ? 0.1 : 0)),
    rateDate: date,
    source: "boi",
  }));
});

let orderNo = 0;
async function addLine(over: Partial<typeof schema.orderLines.$inferInsert> = {}, orderDate = "2026-12-03") {
  const [order] = await db
    .insert(schema.orders)
    .values({ orderNumber: `ORD-${++orderNo}`, customerId: 1, orderDate })
    .returning();
  const [line] = await db
    .insert(schema.orderLines)
    .values({ orderId: order.id, pn: "ABC-1", qty: "10", unitPrice: "20", poNumber: PO, ...over })
    .returning();
  return line.id;
}
const read = async (id: number) =>
  (await db.select().from(schema.orderLines).where(eq(schema.orderLines.id, id)))[0];
const alerts = () => db.select().from(schema.mailUpdates);
const document = (over: Record<string, unknown> = {}) =>
  purchaseDocumentInput.parse({
    docType: "invoice",
    docNumber: "INV-1",
    docDate: "2026-12-10",
    poNumber: PO,
    currency: "USD",
    items: [{ pn: "ABC-1", qty: 10, unitPrice: 2, lineTotal: 20 }],
    emailId: "18fabc1230",
    ...over,
  });
const at = (unitPrice: number, qty = 10) => ({ items: [{ pn: "ABC-1", qty, unitPrice }] });
/** What the edit sheet sends: every field, as the line has it. */
async function edit(id: number, over: Record<string, unknown>) {
  const { poNumber, buyPrice, buyPriceForeign, buyCurrency, shippingCost, qty, qtySupplied, unitPrice } = await read(id);
  const result = await updateLineFields({
    lineId: id, poNumber, buyPrice, buyPriceForeign, buyCurrency, shippingCost, qty, qtySupplied, unitPrice, ...over,
  });
  expect(result.ok).toBe(true);
}

describe("an invoice", () => {
  it("prices the line at its own date's rate, with no bill of lading or delivery", async () => {
    const id = await addLine();
    const result = await recordPurchaseDocuments([document()]);
    expect(result.documents[0].status).toBe("recorded");
    expect(representativeRateOn).toHaveBeenCalledWith("2026-12-10", "USD");
    expect(await read(id)).toMatchObject({
      buyPrice: "7", buyPriceForeign: "2", buyCurrency: "USD", fxRate: "3.5",
      fxRateDate: "2026-12-10", fxRateSource: "boi", priceDocType: "invoice", priceDocDate: "2026-12-10",
    });
    expect(await alerts()).toEqual([]);
  });

  it("changes nothing when it is sent, or refreshed, again", async () => {
    const id = await addLine();
    await recordPurchaseDocuments([document({ charges: [{ kind: "shipping", amount: 7 }] })]);
    const before = await read(id);
    const again = await recordPurchaseDocuments([document({ charges: [{ kind: "shipping", amount: 7 }], emailId: "other" })]);
    expect(again.documents[0].status).toBe("duplicate");
    expect(again.updated).toEqual([]);
    expect((await refreshPurchasePrices()).updated).toEqual([]);
    expect(await read(id)).toEqual(before);
  });

  it("replaces a pro-forma's provisional price and rate", async () => {
    const id = await addLine();
    await recordPurchaseDocuments([document({ docType: "proforma", docNumber: "PF-1", docDate: "2026-12-05" })]);
    expect(await read(id)).toMatchObject({ priceDocType: "proforma", buyPrice: "7" });
    await recordPurchaseDocuments([document({ docDate: "2026-12-21", ...at(2.1) })]);
    expect(await read(id)).toMatchObject({ priceDocType: "invoice", buyPrice: "7.56", fxRate: "3.6" });
    expect(await alerts()).toEqual([]); // +5% in dollars
  });

  it("puts shipping in the shipping cost and fees in the unit price", async () => {
    const id = await addLine();
    await recordPurchaseDocuments([
      document({ charges: [{ kind: "shipping", amount: 10 }, { kind: "other", amount: 2 }], totalBeforeVat: 32 }),
    ]);
    expect(await read(id)).toMatchObject({
      buyPriceForeign: "2.2", buyPrice: "7.7", shippingCost: "35", shippingCostSource: "supplier",
    });
  });

  it("reads any published currency, and shekels", async () => {
    const id = await addLine();
    await recordPurchaseDocuments([document({ docType: "proforma", currency: "CHF" })]);
    expect(await read(id)).toMatchObject({ buyPrice: "8.4", buyCurrency: "CHF" });
    await recordPurchaseDocuments([document({ currency: "₪", ...at(8) })]);
    expect(await read(id)).toMatchObject({
      buyPrice: "8", buyPriceForeign: null, buyCurrency: null, fxRate: null, fxRateSource: "document",
    });
  });

  it("averages partial invoices by quantity, each at its own rate", async () => {
    const id = await addLine();
    await recordPurchaseDocuments([
      document({ docNumber: "A", ...at(2, 4) }),
      document({ docNumber: "B", docDate: "2026-12-20", emailId: "m2", ...at(3, 6) }),
    ]);
    // (4×2×3.5 + 6×3×3.6) / 10
    expect(await read(id)).toMatchObject({ buyPriceForeign: "2.6", buyPrice: "9.28", priceDocDate: "2026-12-20" });
    expect((await refreshPurchasePrices()).updated).toEqual([]);
  });

  it("waits when the rate is not published, and the next run finishes the job", async () => {
    const id = await addLine();
    representativeRateOn.mockResolvedValueOnce(null);
    const first = await recordPurchaseDocuments([document()]);
    expect(first.waitingForRate).toEqual([id]);
    expect(await read(id)).toMatchObject({ buyPrice: null, buyPriceForeign: null });
    await refreshPurchasePrices();
    expect(await read(id)).toMatchObject({ buyPrice: "7" });
  });
});

describe("the supplied quantity", () => {
  it("adds up the partial invoices, without waiting for a rate", async () => {
    const id = await addLine();
    representativeRateOn.mockResolvedValue(null);
    await recordPurchaseDocuments([document({ docNumber: "A", ...at(2, 4) })]);
    expect(await read(id)).toMatchObject({ qtySupplied: "4", qtySuppliedSource: "document", buyPrice: null });
    await recordPurchaseDocuments([document({ docNumber: "B", emailId: "m2", ...at(2, 6) })]);
    expect(await read(id)).toMatchObject({ qtySupplied: "10" });
    expect((await refreshPurchasePrices()).updated).toEqual([]);
  });

  it("counts an invoice whose price could not be read", async () => {
    const id = await addLine();
    await recordPurchaseDocuments([document({ items: [{ pn: "ABC-1", qty: 4, unitPrice: null }] })]);
    expect(await read(id)).toMatchObject({ qtySupplied: "4", buyPrice: null });
  });

  it("comes from invoices only, and keeps the order on the search list after the price is known", async () => {
    const id = await addLine();
    await recordPurchaseDocuments([document({ docType: "purchase_order", docNumber: PO })]);
    expect(await read(id)).toMatchObject({ buyPrice: "7", priceDocType: "purchase_order", qtySupplied: null });
    await recordPurchaseDocuments([document({ docNumber: "A", ...at(2, 4) })]);
    expect(await read(id)).toMatchObject({ buyPrice: "7", qtySupplied: "4" });
    expect(await getPriceWorklist()).toMatchObject([{ allLinesInvoiced: true, awaitingInvoice: true }]);
    await recordPurchaseDocuments([document({ docNumber: "B", emailId: "m2", ...at(2, 6) })]);
    expect(await read(id)).toMatchObject({ buyPrice: "7", qtySupplied: "10" });
    expect(await getPriceWorklist()).toMatchObject([{ awaitingInvoice: false }]);
  });

  it("is not promised by a pro-forma, and never exceeds what the line ordered", async () => {
    const id = await addLine();
    await recordPurchaseDocuments([document({ docType: "proforma" })]);
    expect((await read(id)).qtySupplied).toBeNull();
    await recordPurchaseDocuments([document(at(2, 15))]);
    expect(await read(id)).toMatchObject({ qtySupplied: "10", buyPrice: "7" });
  });

  it("typed by a person stays, raises the gap, and goes back to the invoices when cleared", async () => {
    const id = await addLine();
    await recordPurchaseDocuments([document({ docNumber: "A", ...at(2, 4) })]);
    await setLineQuantities({ lineId: id, qty: "10", qtySupplied: "3" });
    expect(await read(id)).toMatchObject({ qtySupplied: "3", qtySuppliedSource: "manual" });
    await recordPurchaseDocuments([document({ docNumber: "B", emailId: "m2", ...at(2, 6) })]);
    expect(await read(id)).toMatchObject({ qtySupplied: "3", buyPrice: "7" });
    expect((await alerts()).map((a) => a.quote).join()).toContain("כמות מסופקת ידנית 3");
    await setLineQuantities({ lineId: id, qty: "10", qtySupplied: "" });
    expect(await read(id)).toMatchObject({ qtySupplied: "10", qtySuppliedSource: "document" });
  });

  it("is left to a person when two lines share a part number the invoice only partly covers", async () => {
    const first = await addLine();
    const second = await addLine();
    await recordPurchaseDocuments([document(at(2, 12))]);
    expect((await read(first)).qtySupplied).toBeNull();
    expect((await alerts())[0].quote).toContain("יש לעדכן ידנית");
    await recordPurchaseDocuments([document({ docNumber: "B", emailId: "m2", ...at(2, 8) })]);
    expect((await read(first)).qtySupplied).toBe("10");
    expect((await read(second)).qtySupplied).toBe("10");
  });
});

describe("scope", () => {
  it("leaves orders from before December alone, closed December lines not", async () => {
    const old = await addLine({}, "2026-11-30");
    expect((await recordPurchaseDocuments([document()])).documents[0].status).toBe("skipped");
    const closed = await addLine({ isOpen: false });
    await recordPurchaseDocuments([document()]);
    expect(await read(old)).toMatchObject({ buyPrice: null, priceDocType: null });
    expect(await read(closed)).toMatchObject({ buyPrice: "7" });
  });

  it("lists only what is in scope, uninvoiced orders first", async () => {
    await addLine({ poNumber: "111111" }, "2026-11-30");
    await addLine();
    await addLine({ poNumber: "222222" });
    await recordPurchaseDocuments([document()]);
    const list = await getPriceWorklist();
    expect(list.map((e) => [e.poNumber, e.allLinesInvoiced])).toEqual([["222222", false], [PO, true]]);
    expect(list[1].recordedDocuments).toHaveLength(1);
  });
});

describe("a manual price", () => {
  it("stays, and the gap against the invoice is raised once", async () => {
    const id = await addLine();
    await edit(id, { buyPriceForeign: "1.5", buyCurrency: "USD" });
    await recordPurchaseDocuments([document()]);
    // The amount is the person's; the conversion is dated by the invoice.
    expect(await read(id)).toMatchObject({ buyPriceForeign: "1.5", buyPrice: "5.25", fxRateDate: "2026-12-10" });
    await refreshPurchasePrices();
    const raised = await alerts();
    expect(raised).toHaveLength(1);
    expect(raised[0]).toMatchObject({ kind: "buy_price", poNumber: PO, threadId: "18fabc1230" });
    expect(raised[0].quote).toContain("1.5 USD");
    expect(raised[0].quote).toContain("+33.3%");
  });

  it("says nothing when it agrees with the invoice", async () => {
    const id = await addLine();
    await edit(id, { buyPriceForeign: "2", buyCurrency: "USD" });
    await recordPurchaseDocuments([document()]);
    expect(await alerts()).toEqual([]);
  });

  it("typed in shekels over an automatic price, holds until it is cleared", async () => {
    const id = await addLine();
    await recordPurchaseDocuments([document()]);
    await edit(id, { buyPrice: "9" });
    await refreshPurchasePrices();
    expect(await read(id)).toMatchObject({ buyPrice: "9", fxRateSource: "manual" });
    await edit(id, { buyPrice: "" });
    expect(await read(id)).toMatchObject({ buyPrice: "7", fxRateSource: "boi" });
  });

  it("of unknown origin counts as manual", async () => {
    const id = await addLine({ buyPrice: "6.9" });
    await recordPurchaseDocuments([document()]);
    expect(await read(id)).toMatchObject({ buyPrice: "6.9" });
    expect(await alerts()).toEqual([]); // 1.4% apart, across a rate
  });

  it("saving the sheet for another reason does not claim an automatic price", async () => {
    const id = await addLine();
    await recordPurchaseDocuments([document({ charges: [{ kind: "shipping", amount: 10 }] })]);
    await edit(id, { notes: "הערה" });
    expect(await read(id)).toMatchObject({ buyForeignSource: "document", fxRateSource: "boi", shippingCostSource: "supplier" });
  });

  it("shipping cost stays too, and comes back when cleared", async () => {
    const id = await addLine();
    await edit(id, { shippingCost: "20" });
    await recordPurchaseDocuments([document({ charges: [{ kind: "shipping", amount: 10 }] })]);
    expect(await read(id)).toMatchObject({ shippingCost: "20", buyPrice: "7" });
    expect((await alerts())[0].quote).toContain("עלות משלוח ידנית");
    await edit(id, { shippingCost: "" });
    expect(await read(id)).toMatchObject({ shippingCost: "35", shippingCostSource: "supplier" });
  });
});

describe("what goes to a person", () => {
  it("a jump of more than 10%, which is still written — and not one of exactly 10%", async () => {
    const id = await addLine();
    await recordPurchaseDocuments([document({ docType: "proforma" })]);
    await recordPurchaseDocuments([document({ docType: "proforma", docNumber: "P2", docDate: "2026-12-11", ...at(2.2) })]);
    expect(await alerts()).toEqual([]);
    await recordPurchaseDocuments([document({ ...at(1.9) })]);
    expect(await read(id)).toMatchObject({ buyPriceForeign: "1.9" });
    expect((await alerts())[0].quote).toContain("-13.6%");
  });

  it("a rate that moved is not a price that moved", async () => {
    RATES.USD = 3.5;
    await addLine();
    await recordPurchaseDocuments([document({ docType: "proforma" })]);
    representativeRateOn.mockResolvedValue({ rate: "4.5", rateDate: "2026-12-10", source: "boi" });
    await recordPurchaseDocuments([document()]);
    expect(await alerts()).toEqual([]);
  });

  it("an unknown part number, an unreadable figure and a credit note — price untouched", async () => {
    const id = await addLine();
    await recordPurchaseDocuments([document({ items: [{ pn: "OTHER", qty: 10, unitPrice: 2 }] })]);
    await recordPurchaseDocuments([document({ docNumber: "2", items: [{ pn: "ABC-1", qty: 10, unitPrice: null }] })]);
    await recordPurchaseDocuments([document({ docNumber: "3", docType: "credit_note" })]);
    expect(await read(id)).toMatchObject({ buyPrice: null });
    const quotes = (await alerts()).map((a) => a.quote).join("\n");
    expect(quotes).toContain("OTHER");
    expect(quotes).toContain("מחיר ליחידה לא ברור");
    expect(quotes).toContain("זיכוי");
  });

  it("supplier shipping on a line a courier invoice already charged", async () => {
    const id = await addLine({ shippingCost: "120" });
    const [invoice] = await db.insert(schema.courierInvoices).values({ courier: "DHL", invoiceNumber: "1" }).returning();
    await db.insert(schema.courierInvoiceAllocations).values({ invoiceId: invoice.id, lineId: id, amount: "120" });
    await recordPurchaseDocuments([document({ charges: [{ kind: "shipping", amount: 10 }] })]);
    expect(await read(id)).toMatchObject({ shippingCost: "120", buyPrice: "7" });
    expect((await alerts())[0].quote).toContain("בלדר");
  });
});

describe("together with the purchase-order upload", () => {
  const upload = (id: number, unitCost: number, currency: "USD" | "ILS" = "USD") =>
    writePurchaseOrderCosts({
      poNumber: PO, supplier: null, currency, sourceFile: null, matches: [{ lineId: id, unitCost, qty: 10 }],
    });

  it("an uploaded order's price is automatic: the invoice replaces it", async () => {
    const id = await addLine();
    await upload(id, 1.95);
    await recordPurchaseDocuments([document()]);
    expect(await read(id)).toMatchObject({ buyPriceForeign: "2", poUnitCost: "1.95" });
  });

  it("an upload after the invoice is recorded beside it, not over it", async () => {
    const id = await addLine();
    await recordPurchaseDocuments([document()]);
    for (const currency of ["USD", "ILS"] as const) {
      await upload(id, 5, currency);
      expect(await read(id)).toMatchObject({ buyPriceForeign: "2", buyPrice: "7", poUnitCost: "5" });
    }
  });

  it("the order's own mail only dates the uploaded price", async () => {
    const id = await addLine();
    await upload(id, 1.95);
    await recordPurchaseDocuments([document({ docType: "purchase_order", docNumber: PO })]);
    expect(await read(id)).toMatchObject({ buyPriceForeign: "1.95", buyPrice: "6.83", priceDocType: "purchase_order" });
  });
});
