import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";

// Against a real (in-process) Postgres: the worklists decide in SQL what the writers
// decide in code, and a line with several waybills has to survive the trip through both.
const { holder } = vi.hoisted(() => ({ holder: {} as { db: unknown } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("./fx-fetch", () => ({ representativeRateOn: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/require-session", () => ({ requireSession: vi.fn() }));
vi.mock("@/db", () => ({
  get db() {
    return holder.db;
  },
}));

const client = new PGlite();
const db = drizzle(client, { schema });
holder.db = db;

const { addLineBol, removeLineBol, updateLineFields } = await import("@/app/actions/orders");
const { getBolWorklist, getShipmentWorklist } = await import("@/db/queries");
const { writeBolMatches } = await import("./bol-write");
const { writeShipmentUpdates } = await import("./shipment-write");
const { lineProfit } = await import("./profit");
const { lineBols } = await import("./shipments");
const { lineStatus } = await import("./status");
const { bolMatchInput, courierShipmentInput, shipmentUpdateInput } = await import("./validation");

beforeAll(async () => {
  for (const file of readdirSync("drizzle").filter((f) => f.endsWith(".sql")).sort()) {
    await client.exec(readFileSync(`drizzle/${file}`, "utf8"));
  }
});

beforeEach(async () => {
  await db.execute(
    sql`truncate order_lines, orders, customers, audit_log, courier_invoices restart identity cascade`,
  );
  await db.insert(schema.customers).values({ name: "לקוח" });
  await db.insert(schema.orders).values({ orderNumber: "ORD-1", customerId: 1 });
});

async function addLine(over: Partial<typeof schema.orderLines.$inferInsert> = {}) {
  const [line] = await db
    .insert(schema.orderLines)
    .values({
      orderId: 1, pn: "ABC-1", qty: "100", unitPrice: "20", buyPrice: "10",
      poNumber: "4500012345", bol: "FIRST-001", carrier: "DHL", ...over,
    })
    .returning();
  return line.id;
}
const read = async (id: number) =>
  (await db.select().from(schema.orderLines).where(eq(schema.orderLines.id, id)))[0];
const report = (over: Record<string, unknown>) =>
  writeShipmentUpdates([shipmentUpdateInput.parse({ status: "delivered", ...over })]);
const mail = (bol: string) =>
  writeBolMatches([bolMatchInput.parse({ bol, poNumber: "4500012345" })]);
const invoice = (invoiceNumber: string, bol: string, amount: string) =>
  db.insert(schema.courierInvoices).values({
    courier: "DHL", invoiceNumber, amount,
    shipments: [courierShipmentInput.parse({ bol, amount, lineId: null })],
  });

describe("a line with several waybills", () => {
  it("tracks each of them, and is green only when all were delivered", async () => {
    const id = await addLine({ shipmentStatus: "in_transit" });
    expect(await addLineBol({ lineId: id, bol: "SECOND-002", carrier: "UPS" })).toMatchObject({ ok: true });
    expect(await read(id)).toMatchObject({ bol: "SECOND-002", carrier: "UPS", shipmentStatus: null });
    const work = await getShipmentWorklist();
    expect(work.map((w) => [w.lineId, w.bol, w.carrier]).sort()).toEqual([
      [id, "FIRST-001", "DHL"], [id, "SECOND-002", "UPS"],
    ]);

    // Without saying which box, the report is refused rather than guessed.
    expect((await report({ lineId: id })).results[0].status).toBe("skipped");
    expect((await report({ lineId: id, bol: "OTHER-9" })).results[0].status).toBe("skipped");

    await report({ lineId: id, bol: "SECOND-002", deliveredAt: "2026-12-20" });
    expect(lineStatus(await read(id))).toBe("blue");
    expect((await getShipmentWorklist()).map((w) => w.bol)).toEqual(["FIRST-001"]);

    await report({ lineId: id, bol: "first 001", deliveredAt: "2026-12-22" });
    expect(lineStatus(await read(id))).toBe("green");
    expect(await getShipmentWorklist()).toEqual([]);
    const again = await report({ lineId: id, bol: "FIRST-001", deliveredAt: "2026-12-22" });
    expect(again.results[0].status).toBe("unchanged");
  });

  it("adds every courier invoice to the shipping cost, so profit drops by it", async () => {
    const id = await addLine();
    await invoice("INV-1", "FIRST-001", "150");
    await invoice("INV-2", "SECOND-002", "80");
    await addLineBol({ lineId: id, bol: "SECOND-002" });
    const line = await read(id);
    expect(Number(line.shippingCost)).toBe(230);
    expect(lineProfit(line)).toBe(1000 - 230);
  });

  it("charges a late invoice for the earlier waybill too", async () => {
    const id = await addLine();
    await invoice("INV-1", "FIRST-001", "150");
    await addLineBol({ lineId: id, bol: "SECOND-002" });
    expect(Number((await read(id)).shippingCost)).toBe(150);
    await addLineBol({ lineId: id, bol: "THIRD-003" });
    await invoice("INV-2", "SECOND-002", "80");
    await addLineBol({ lineId: id, bol: "FOURTH-004" });
    expect(Number((await read(id)).shippingCost)).toBe(230);
  });

  it("refuses a number that is already there, and removes one typed by mistake", async () => {
    const id = await addLine({ shipmentStatus: "delivered", shipmentStatusAt: new Date("2026-12-01T10:00:00Z") });
    expect((await addLineBol({ lineId: id, bol: "first-001" })).ok).toBe(false);
    expect((await addLineBol({ lineId: id, bol: " " })).ok).toBe(false);
    await addLineBol({ lineId: id, bol: "TYPO-1" });
    await removeLineBol(id, "TYPO-1");
    expect(await read(id)).toMatchObject({
      bol: "FIRST-001", carrier: "DHL", shipmentStatus: "delivered", earlierShipments: [],
      shipmentStatusAt: new Date("2026-12-01T10:00:00Z"),
    });
  });
});

describe("a further number arriving by itself", () => {
  it("is looked for on a partly supplied line, and added after the first", async () => {
    const id = await addLine({ qtySupplied: "40", shipmentStatus: "in_transit" });
    expect(await getBolWorklist()).toMatchObject([{ lineId: id, knownBols: ["FIRST-001"] }]);
    // The mail about the first box is still in the mailbox.
    expect((await mail("FIRST-001")).written).toBe(0);
    expect((await mail("SECOND-002")).written).toBe(1);
    expect(await read(id)).toMatchObject({ bol: "SECOND-002", bolSource: "auto", shipmentStatus: null });
    expect((await mail("FIRST-001")).written).toBe(0);
    expect(lineBols(await read(id))).toEqual(["SECOND-002", "FIRST-001"]);
  });

  it("is accepted, though not looked for, while the supplied quantity is unknown", async () => {
    const id = await addLine();
    expect(await getBolWorklist()).toEqual([]);
    expect((await mail("SECOND-002")).written).toBe(1);
    expect(lineBols(await read(id))).toEqual(["SECOND-002", "FIRST-001"]);
  });

  it("goes to the line still waiting, not to every line of the purchase order", async () => {
    const shipped = await addLine();
    const waiting = await addLine({ pn: "XYZ-2", bol: null });
    expect((await mail("SECOND-002")).results).toMatchObject([{ lineId: waiting, status: "written" }]);
    expect((await read(shipped)).bol).toBe("FIRST-001");
  });

  it("goes to every line that may still get goods, when they all have a number", async () => {
    const unknown = await addLine();
    const alsoUnknown = await addLine({ pn: "XYZ-2" });
    const invoiced = await addLine({ pn: "XYZ-3", qtySupplied: "100", qtySuppliedSource: "document" });
    const done = await addLine({ pn: "XYZ-4", qtySupplied: "100", qtySuppliedSource: "manual" });
    const arrived = await addLine({ pn: "XYZ-5", manualStatus: "הגיע" });
    expect((await mail("SECOND-002")).written).toBe(2);
    for (const id of [unknown, alsoUnknown]) {
      expect(lineBols(await read(id))).toEqual(["SECOND-002", "FIRST-001"]);
    }
    for (const id of [invoiced, done, arrived]) expect((await read(id)).bol).toBe("FIRST-001");
    // The same mail again, and the first one, change nothing.
    expect((await mail("SECOND-002")).written + (await mail("FIRST-001")).written).toBe(0);
  });

  it("takes two shipments from two mails of one run, but not two numbers from one mail", async () => {
    const id = await addLine();
    const from = (bol: string, sourceEmailId: string) =>
      bolMatchInput.parse({ bol, poNumber: "4500012345", sourceEmailId });
    await writeBolMatches([from("SECOND-002", "m2"), from("THIRD-003", "m3"), from("OTHER-9", "m3")]);
    expect(lineBols(await read(id))).toEqual(["THIRD-003", "SECOND-002", "FIRST-001"]);
  });

  it("does not come back once a person took it off", async () => {
    const id = await addLine();
    await mail("SECOND-002");
    await removeLineBol(id, "SECOND-002");
    expect((await mail("SECOND-002")).results[0]).toMatchObject({ status: "skipped" });
    expect((await read(id)).bol).toBe("FIRST-001");
    // Cleared to nothing, the line is searched for again — for another number.
    await removeLineBol(id, "FIRST-001");
    expect(await getBolWorklist()).toMatchObject([{ knownBols: ["SECOND-002", "FIRST-001"] }]);
    expect((await mail("FIRST-001")).written).toBe(0);
    // The same person may change their mind.
    await addLineBol({ lineId: id, bol: "FIRST-001" });
    expect(await read(id)).toMatchObject({ bol: "FIRST-001", dismissedBols: ["SECOND-002"] });
  });

  it("is accepted after the last invoice was read, which often comes first", async () => {
    const id = await addLine({ qtySupplied: "100", qtySuppliedSource: "document" });
    expect((await mail("SECOND-002")).written).toBe(1);
    expect(lineBols(await read(id))).toEqual(["SECOND-002", "FIRST-001"]);
  });

  it("is not added when the whole quantity came", async () => {
    await addLine({ qtySupplied: "100", qtySuppliedSource: "manual", shipmentStatus: "delivered" });
    expect(await getBolWorklist()).toEqual([]);
    expect((await mail("SECOND-002")).written).toBe(0);
  });
});

it("starts tracking afresh when the number is replaced by hand", async () => {
  const id = await addLine({ shipmentStatus: "delivered" });
  await updateLineFields({ lineId: id, bol: "FIXED-1", qty: "100", unitPrice: "20", buyPrice: "10" });
  expect(await read(id)).toMatchObject({ bol: "FIXED-1", shipmentStatus: null });
});
