/**
 * Bring approved courier invoices to the current cost rule: no VAT, and a waybill
 * that covers several lines split by the value of the goods.
 *
 *   npm run courier:recompute            # report only, writes nothing
 *   npm run courier:recompute -- --apply # actually write
 *
 * New approvals follow the rule by themselves (src/lib/courier-match.ts); this is
 * for the invoices approved before it.
 *
 * Dry by default. It never touches a shipping cost it cannot explain: a line whose
 * figure is not the sum of its allocations was typed by hand, and the invoices that
 * feed it are left as they are and reported. The same goes for an invoice whose
 * stored shipments no longer describe its allocations. Shekel invoices only.
 */
import { config } from "dotenv";
config({ path: [".env.local", ".env"] });

import { eq, inArray, sql } from "drizzle-orm";
import { neonConfig, Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import ws from "ws";
import { z } from "zod";
import {
  auditLog,
  courierInvoiceAllocations,
  courierInvoices,
  customers,
  orderLines,
  orders,
} from "../src/db/schema";
import { allocationsFromShipments, resplitByValue } from "../src/lib/courier-match";
import { courierShipmentInput } from "../src/lib/validation";

if (typeof WebSocket === "undefined") {
  neonConfig.webSocketConstructor = ws;
}

const cents = (v: string | number | null) => Math.round(Number(v ?? 0) * 100);
const ils = (c: number) => `₪${(c / 100).toFixed(2)}`;

async function main() {
  const apply = process.argv.includes("--apply");
  if (!process.env.DATABASE_URL) {
    console.error("courier:recompute — DATABASE_URL is not set.");
    process.exitCode = 1;
    return;
  }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const db = drizzle(pool);

  try {
    const lines = await db
      .select({
        lineId: orderLines.id,
        orderNumber: orders.orderNumber,
        customerName: customers.name,
        pn: orderLines.pn,
        poNumber: orderLines.poNumber,
        supplier: orderLines.supplier,
        bol: orderLines.bol,
        shippingCost: orderLines.shippingCost,
        orderDate: orders.orderDate,
        isOpen: orderLines.isOpen,
        qty: orderLines.qty,
        unitPrice: orderLines.unitPrice,
        buyPrice: orderLines.buyPrice,
      })
      .from(orderLines)
      .innerJoin(orders, eq(orderLines.orderId, orders.id))
      .innerJoin(customers, eq(orders.customerId, customers.id));
    const costOf = new Map(lines.map((l) => [l.lineId, l.shippingCost]));

    const allocations = await db.select().from(courierInvoiceAllocations);
    const sums = new Map<number, number>();
    for (const a of allocations) sums.set(a.lineId, (sums.get(a.lineId) ?? 0) + cents(a.amount));
    const byHand = new Set(
      [...sums].filter(([id, sum]) => cents(costOf.get(id) ?? null) !== sum).map(([id]) => id),
    );

    const invoices = await db.select().from(courierInvoices).orderBy(courierInvoices.id);
    let changed = 0;
    let before = 0;
    let after = 0;
    const skipped: string[] = [];

    for (const invoice of invoices) {
      const current = allocations.filter((a) => a.invoiceId === invoice.id);
      if (current.length === 0) continue;
      const name = `${invoice.courier} ${invoice.invoiceNumber}`;
      if (invoice.currency !== "ILS") {
        skipped.push(`${name}: currency ${invoice.currency}`);
        continue;
      }
      const stored = z.array(courierShipmentInput).safeParse(invoice.shipments);
      if (!stored.success || stored.data.length === 0) {
        skipped.push(`${name}: no stored breakdown`);
        continue;
      }
      if (current.some((a) => byHand.has(a.lineId))) {
        skipped.push(`${name}: a line's shipping cost was typed by hand`);
        continue;
      }
      const shipments = resplitByValue(stored.data, lines);
      const next = allocationsFromShipments(shipments);
      const was = new Map(current.map((a) => [a.lineId, cents(a.amount)]));
      const now = new Map(next.map((a) => [a.lineId, cents(a.amount)]));
      if (was.size !== now.size || [...was.keys()].some((id) => !now.has(id))) {
        skipped.push(`${name}: stored shipments and allocations name different lines`);
        continue;
      }
      if ([...was].every(([id, c]) => now.get(id) === c)) continue;

      const oldTotal = [...was.values()].reduce((a, b) => a + b, 0);
      const newTotal = [...now.values()].reduce((a, b) => a + b, 0);
      changed++;
      before += oldTotal;
      after += newTotal;
      console.log(`  ${name}: ${ils(oldTotal)} → ${ils(newTotal)} (${now.size} lines)`);
      if (!apply) continue;

      await db.transaction(async (tx) => {
        // Someone may have saved this invoice since it was read; their edit wins.
        const [locked] = await tx
          .select({ updatedAt: courierInvoices.updatedAt })
          .from(courierInvoices)
          .where(eq(courierInvoices.id, invoice.id))
          .for("update");
        if (locked?.updatedAt?.getTime() !== invoice.updatedAt?.getTime()) {
          throw new Error(`${name} was edited during the run; run again`);
        }
        await tx
          .delete(courierInvoiceAllocations)
          .where(eq(courierInvoiceAllocations.invoiceId, invoice.id));
        await tx
          .insert(courierInvoiceAllocations)
          .values(next.map((a) => ({ ...a, invoiceId: invoice.id })));
        await tx
          .update(courierInvoices)
          .set({ shipments, updatedAt: new Date() })
          .where(eq(courierInvoices.id, invoice.id));
        const totals = await tx
          .select({
            lineId: courierInvoiceAllocations.lineId,
            total: sql<string>`sum(${courierInvoiceAllocations.amount})`,
          })
          .from(courierInvoiceAllocations)
          .where(inArray(courierInvoiceAllocations.lineId, [...now.keys()]))
          .groupBy(courierInvoiceAllocations.lineId);
        for (const { lineId, total } of totals) {
          await tx
            .update(orderLines)
            .set({ shippingCost: total, updatedAt: new Date() })
            .where(eq(orderLines.id, lineId));
        }
        await tx.insert(auditLog).values({
          entity: "courier_invoice",
          entityId: invoice.id,
          action: "reallocate",
          actor: "agent:courier-recompute",
          diff: {
            source: { script: "courier:recompute" },
            allocations: {
              from: Object.fromEntries([...was].map(([id, c]) => [id, c / 100])),
              to: Object.fromEntries([...now].map(([id, c]) => [id, c / 100])),
            },
          },
        });
      });
    }

    for (const reason of skipped) console.log(`  left alone — ${reason}`);
    console.log(
      `courier:recompute — ${apply ? "changed" : "would change"} ${changed} invoices: ` +
        `${ils(before)} → ${ils(after)}. Left alone: ${skipped.length}.` +
        (apply ? "" : " Re-run with --apply to write."),
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
