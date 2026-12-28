"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { customers, orderLines, orders, type OrderLine } from "@/db/schema";
import { audit } from "@/lib/audit";
import { allocatePendingCourierShipments } from "@/lib/courier-allocate";
import { staleConversionFields } from "@/lib/currency";
import { convertBuyPriceToIls } from "@/lib/fx-apply";
import { applyLineFields } from "@/lib/line-fields";
import { poKey } from "@/lib/mail-updates";
import { parseNumeric } from "@/lib/numeric";
import { refreshPurchasePrices } from "@/lib/purchase-price-write";
import { requireSession } from "@/lib/require-session";
import { suppliedQtyFields } from "@/lib/supplied-qty";
import { dismissBol, lineBols, nextShipmentFields, removeShipmentFields, sameBol, UNTRACKED } from "@/lib/shipments";
import { MANUAL_STATUSES } from "@/lib/status";
import {
  customerFromOrderNumber,
  lineBolInput,
  lineQuantitiesInput,
  manualFieldsInput,
  orderInput,
  type OrderInput,
} from "@/lib/validation";

export type ActionResult =
  | { ok: true; message?: string }
  | { ok: false; error: string; duplicate?: boolean };

/**
 * Every page a line change can show up on: the open-orders list, the monthly
 * ledger, the bill-of-lading page, and the dashboard that sums all three. Spelled
 * out once so a new page cannot be forgotten by one caller out of five.
 */
function revalidateLinePages() {
  revalidatePath("/");
  revalidatePath("/orders");
  revalidatePath("/monthly");
  revalidatePath("/bol");
}

async function getOrCreateCustomer(
  tx: Pick<typeof db, "select" | "insert">,
  name: string,
  note: string | null,
): Promise<number> {
  const existing = await tx.select().from(customers).where(eq(customers.name, name)).limit(1);
  if (existing[0]) return existing[0].id;
  const inserted = await tx
    .insert(customers)
    .values({ name, note })
    .onConflictDoNothing()
    .returning({ id: customers.id });
  if (inserted[0]) return inserted[0].id;
  const again = await tx.select().from(customers).where(eq(customers.name, name)).limit(1);
  return again[0].id;
}

/** Creates order + lines in a transaction. Used by manual intake and staged approval. */
export async function createOrder(input: OrderInput): Promise<ActionResult> {
  await requireSession();
  // Some order numbers name their customer by themselves (966… is always 2470).
  // Applied before validation, so such an order is filed correctly even when the
  // document was read wrong — or when no name was read at all.
  const byPrefix = customerFromOrderNumber(input.orderNumber ?? "");
  const parsed = orderInput.safeParse(
    byPrefix ? { ...input, customerName: byPrefix } : input,
  );
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "קלט לא תקין" };
  }
  const data = parsed.data;

  try {
    const orderId = await db.transaction(async (tx) => {
      const customerId = await getOrCreateCustomer(tx, data.customerName, data.customerNote);

      const existing = await tx
        .select({ id: orders.id })
        .from(orders)
        .where(and(eq(orders.orderNumber, data.orderNumber), eq(orders.customerId, customerId)))
        .limit(1);
      if (existing[0] && !data.allowDuplicate) {
        throw new DuplicateOrderError();
      }

      const [order] = await tx
        .insert(orders)
        .values({
          orderNumber: data.orderNumber,
          customerId,
          orderDate: data.orderDate,
          sourceFormat: data.sourceFormat,
          sourceFile: data.sourceFile,
        })
        .returning({ id: orders.id });

      await tx.insert(orderLines).values(
        data.lines.map((line, i) => ({
          orderId: order.id,
          lineNo: i + 1,
          pn: line.pn,
          sku: line.sku,
          qty: line.qty,
          unitPrice: line.unitPrice,
          contractDueDate: line.contractDueDate,
          notes: line.notes,
        })),
      );
      return order.id;
    });

    await audit("order", orderId, "create", {
      orderNumber: data.orderNumber,
      customer: data.customerName,
      lines: data.lines.length,
      source: data.sourceFormat,
    });
    revalidateLinePages();
    revalidatePath("/intake");
    return { ok: true, message: `הזמנה ${data.orderNumber} נוספה למעקב` };
  } catch (e) {
    if (e instanceof DuplicateOrderError) {
      return {
        ok: false,
        duplicate: true,
        error: `הזמנה ${data.orderNumber} כבר קיימת ללקוח ${data.customerName}`,
      };
    }
    console.error("createOrder failed", e);
    return { ok: false, error: "שגיאה בשמירת ההזמנה" };
  }
}

class DuplicateOrderError extends Error {}

/** Set manual_status; returns previous value so the toast "undo" can restore it. */
export async function setManualStatus(
  lineId: number,
  status: string | null,
): Promise<ActionResult & { previous?: string | null }> {
  await requireSession();
  if (status !== null && !MANUAL_STATUSES.includes(status as (typeof MANUAL_STATUSES)[number])) {
    return { ok: false, error: "סטטוס לא חוקי" };
  }
  const [existing] = await db
    .select({ manualStatus: orderLines.manualStatus })
    .from(orderLines)
    .where(eq(orderLines.id, lineId));
  if (!existing) return { ok: false, error: "השורה לא נמצאה" };

  await db
    .update(orderLines)
    .set({ manualStatus: status, updatedAt: new Date() })
    .where(eq(orderLines.id, lineId));
  await audit("order_line", lineId, "set_manual_status", {
    from: existing.manualStatus,
    to: status,
  });
  revalidateLinePages();
  return { ok: true, previous: existing.manualStatus };
}

/**
 * Ordered and supplied quantity only, for the popover on the open-orders screen.
 * Apart from updateLineFields because that one writes every manual field, so
 * calling it with two would blank the rest.
 */
export async function setLineQuantities(input: unknown): Promise<ActionResult> {
  await requireSession();
  const parsed = lineQuantitiesInput.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "קלט לא תקין" };
  }
  const { lineId, ...fields } = parsed.data;
  const [existing] = await db.select().from(orderLines).where(eq(orderLines.id, lineId));
  if (!existing) return { ok: false, error: "השורה לא נמצאה" };

  await applyLineFields(existing, {
    ...fields,
    ...suppliedQtyFields(existing, fields.qtySupplied),
  });
  // Cleared, or measured against another ordered quantity: the invoices may answer now.
  if (existing.poNumber) await refreshPurchasePrices([existing.poNumber]);
  revalidateLinePages();
  return { ok: true, message: "הכמויות עודכנו" };
}

/**
 * Another waybill on a line. The one it holds is kept as an earlier shipment, and
 * both are tracked and matched to courier invoices from here on.
 */
export async function addLineBol(input: unknown): Promise<ActionResult> {
  await requireSession();
  const parsed = lineBolInput.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "קלט לא תקין" };
  }
  const { lineId, bol, carrier } = parsed.data;
  const [existing] = await db.select().from(orderLines).where(eq(orderLines.id, lineId));
  if (!existing) return { ok: false, error: "השורה לא נמצאה" };
  if (!existing.isOpen) return { ok: false, error: "השורה סגורה. יש לפתוח אותה מחדש כדי להוסיף שטר מטען" };
  if (lineBols(existing).some((b) => sameBol(b, bol))) {
    return { ok: false, error: "שטר המטען הזה כבר רשום בשורה" };
  }

  await applyLineFields(
    existing,
    {
      ...nextShipmentFields(existing, { bol, carrier, bolSource: "manual", bolConfidence: null }),
      dismissedBols: (existing.dismissedBols ?? []).filter((b) => !sameBol(b, bol)),
    },
  );
  // Its courier invoice may already be in, waiting for a line to carry the number.
  await allocatePendingCourierShipments();
  revalidateLinePages();
  return { ok: true, message: "שטר המטען נוסף" };
}

/** Takes a waybill off a line; removing the latest brings back the one before it. */
export async function removeLineBol(lineId: number, bol: string): Promise<ActionResult> {
  await requireSession();
  const [existing] = await db.select().from(orderLines).where(eq(orderLines.id, lineId));
  if (!existing) return { ok: false, error: "השורה לא נמצאה" };
  const fields = removeShipmentFields(existing, bol);
  if (!fields) return { ok: false, error: "שטר המטען לא נמצא בשורה" };
  // Remembered, or the next mailbox run would find the same mail and put it back.
  await applyLineFields(existing, { ...fields, dismissedBols: dismissBol(existing, bol) });
  revalidateLinePages();
  return { ok: true, message: "שטר המטען הוסר" };
}

export async function updateLineFields(input: unknown): Promise<ActionResult> {
  await requireSession();
  const parsed = manualFieldsInput.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "קלט לא תקין" };
  }
  const { lineId, ...fields } = parsed.data;

  const [existing] = await db.select().from(orderLines).where(eq(orderLines.id, lineId));
  if (!existing) return { ok: false, error: "השורה לא נמצאה" };

  // Editing the BOL by hand takes ownership of it: drop the "auto" marker and
  // the agent's confidence so the UI stops flagging it as unreviewed.
  const toWrite: Record<string, unknown> = {
    ...fields,
    ...suppliedQtyFields(existing, fields.qtySupplied),
  };
  const quantityChanged =
    parseNumeric(fields.qty) !== parseNumeric(existing.qty) ||
    parseNumeric(fields.qtySupplied) !== parseNumeric(existing.qtySupplied);
  if (String(fields.bol ?? "") !== String(existing.bol ?? "")) {
    toWrite.bolSource = fields.bol ? "manual" : null;
    toWrite.bolConfidence = null;
    // What was known about the old number says nothing about this one: left in place,
    // a delivered status would keep the new shipment from ever being tracked.
    Object.assign(toWrite, UNTRACKED);
    if (existing.bol?.trim()) toWrite.dismissedBols = dismissBol(existing, existing.bol);
  }

  // Same idea for the shekel buy price, and it matters more: the twice-daily run
  // re-converts a price it converted itself, and would otherwise walk straight
  // over a figure a person had just corrected. `fx_rate_source` is what says who
  // owns the number, so typing one here has to claim it.
  if (String(fields.buyPrice ?? "") !== String(existing.buyPrice ?? "")) {
    toWrite.fxRateSource = fields.buyPrice ? "manual" : null;
  }

  // A foreign price means nothing without its currency: dollars when the sheet
  // did not say (the only currency there used to be), and none once it is cleared.
  toWrite.buyCurrency = fields.buyPriceForeign ? (fields.buyCurrency ?? "USD") : null;

  // Typing a foreign price, or a shipping cost, takes ownership of it: the nightly
  // price update leaves it alone from now on. Clearing it hands it back.
  const foreignChanged =
    parseNumeric(fields.buyPriceForeign) !== parseNumeric(existing.buyPriceForeign) ||
    toWrite.buyCurrency !== (existing.buyPriceForeign ? (existing.buyCurrency ?? "USD") : null);
  if (foreignChanged) toWrite.buyForeignSource = fields.buyPriceForeign ? "manual" : null;
  const shippingChanged =
    parseNumeric(fields.shippingCost) !== parseNumeric(existing.shippingCost);
  if (shippingChanged) toWrite.shippingCostSource = null;
  // Another purchase order means another set of documents.
  const poChanged = poKey(fields.poNumber) !== poKey(existing.poNumber);
  if (poChanged) Object.assign(toWrite, { priceDocType: null, priceDocDate: null });

  // A new foreign amount or currency — or none at all — makes the conversion
  // beside it stale. When the shekel figure was the app's conversion it is undone,
  // and redone from the new price (now if the line has a delivery date, else by
  // the sweep once it does); a shekel figure a person typed — in this same save or
  // before — or one from our own shekel purchase order stands, and only a rate
  // that no longer belongs to the currency is dropped.
  const typedShekels = String(fields.buyPrice ?? "") !== String(existing.buyPrice ?? "");
  const stale = staleConversionFields(
    typedShekels ? { ...existing, fxRateSource: "manual", buyPrice: fields.buyPrice } : existing,
    fields.buyPriceForeign ?? null,
    (toWrite.buyCurrency as string | null) ?? null,
  );
  Object.assign(toWrite, stale);
  if (!typedShekels && "buyPrice" in stale && fields.buyPriceForeign) {
    Object.assign(
      toWrite,
      await convertBuyPriceToIls(
        { ...existing, ...toWrite } as OrderLine,
        fields.buyPriceForeign,
        toWrite.buyCurrency as string,
        fields.deliveredAt ?? existing.deliveredAt,
      ),
    );
  }

  await applyLineFields(existing, toWrite);
  // A bill of lading or PO typed by hand is a key a courier invoice may have been
  // waiting for — same second look as after an automatic write.
  const keyChanged =
    String(fields.bol ?? "") !== String(existing.bol ?? "") ||
    String(fields.poNumber ?? "") !== String(existing.poNumber ?? "");
  if (keyChanged) await allocatePendingCourierShipments();
  // The documents already read may have an answer for this line now — a manual price
  // was cleared, or the line joined a purchase order whose invoice is in.
  if (fields.poNumber && (typedShekels || foreignChanged || shippingChanged || poChanged || quantityChanged)) {
    await refreshPurchasePrices([fields.poNumber]);
  }
  revalidateLinePages();
  return { ok: true, message: "השורה עודכנה" };
}

export async function setLineOpen(lineId: number, isOpen: boolean): Promise<ActionResult> {
  await requireSession();
  const [existing] = await db
    .select({ isOpen: orderLines.isOpen })
    .from(orderLines)
    .where(eq(orderLines.id, lineId));
  if (!existing) return { ok: false, error: "השורה לא נמצאה" };

  await db
    .update(orderLines)
    .set({ isOpen, updatedAt: new Date() })
    .where(eq(orderLines.id, lineId));
  await audit("order_line", lineId, isOpen ? "reopen" : "close", { from: existing.isOpen });
  revalidateLinePages();
  return { ok: true, message: isOpen ? "השורה נפתחה מחדש" : "השורה נסגרה" };
}

export async function deleteLine(lineId: number): Promise<ActionResult> {
  await requireSession();
  const [existing] = await db.select().from(orderLines).where(eq(orderLines.id, lineId));
  if (!existing) return { ok: false, error: "השורה לא נמצאה" };

  await db.transaction(async (tx) => {
    await tx.delete(orderLines).where(eq(orderLines.id, lineId));
    // Remove the parent order if it has no lines left.
    const remaining = await tx
      .select({ id: orderLines.id })
      .from(orderLines)
      .where(eq(orderLines.orderId, existing.orderId))
      .limit(1);
    if (!remaining[0]) {
      await tx.delete(orders).where(eq(orders.id, existing.orderId));
    }
  });
  await audit("order_line", lineId, "delete", { pn: existing.pn, orderId: existing.orderId });
  revalidateLinePages();
  return { ok: true, message: "השורה נמחקה" };
}
