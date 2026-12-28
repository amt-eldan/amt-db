import { and, asc, desc, eq, gte, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  auditLog,
  courierInvoiceAllocations,
  courierInvoiceFiles,
  courierInvoices,
  customers,
  fxRates,
  mailUpdates,
  orderLines,
  orders,
  stagedCourierInvoices,
  stagedOrders,
  supplierInvoiceFiles,
  supplierInvoices,
} from "@/db/schema";
import type { BolCandidateLine } from "@/lib/bol-match";
import type { PoCandidateLine } from "@/lib/po-match";
import type { CourierLineOption } from "@/lib/courier-match";
import {
  emptyMailUpdateCounts,
  isMailUpdateKind,
  poKey,
  type MailUpdateCounts,
} from "@/lib/mail-updates";
import { monthRange } from "@/lib/format";
import { isFullySupplied } from "@/lib/supplied-qty";
import { awaitsNextBol, lineBols, mayAddBol, type EarlierShipment } from "@/lib/shipments";
import {
  courierInvoiceDraft,
  courierShipmentInput,
  type CourierInvoiceDraft,
  type CourierShipmentInput,
} from "@/lib/validation";

export interface LineRow {
  lineId: number;
  orderId: number;
  orderNumber: string;
  orderDate: string | null;
  /** When the order came in from the customer — see `receivedDateSql`. */
  receivedDate: string;
  customerId: number;
  customerName: string;
  customerNote: string | null;
  pn: string | null;
  sku: string | null;
  qty: string | null;
  /** Supplied so far; null when nobody recorded it. See lib/supplied-qty. */
  qtySupplied: string | null;
  /** 'manual' | 'document' — a person's figure, or the supplier's invoices. */
  qtySuppliedSource: string | null;
  unitPrice: string | null;
  poNumber: string | null;
  supplier: string | null;
  buyPrice: string | null;
  shippingCost: string | null;
  contractDueDate: string | null;
  deliveryUpdate: string | null;
  paymentMethod: string | null;
  bol: string | null;
  carrier: string | null;
  bolSource: string | null;
  bolConfidence: string | null;
  shipmentStatus: string | null;
  shipmentStatusAt: Date | null;
  /** The carrier's own wording, refreshed on every check. See schema.ts. */
  shipmentStatusText: string | null;
  shipmentEta: string | null;
  deliveredAt: string | null;
  /** The shipments before the one `bol` names — see lib/shipments. */
  earlierShipments: EarlierShipment[] | null;
  /** Unit buy price in `buyCurrency`, unconverted. */
  buyPriceForeign: string | null;
  buyCurrency: string | null;
  fxRate: string | null;
  fxRateDate: string | null;
  fxRateSource: string | null;
  /** What our purchase order printed — the comparison side, see lib/po-compare. */
  poUnitCost: string | null;
  poCurrency: string | null;
  poQty: string | null;
  /** The supplier document behind the price; anything but 'invoice' is provisional. */
  priceDocType: string | null;
  priceDocDate: string | null;
  notes: string | null;
  manualStatus: string | null;
  isOpen: boolean;
  createdAt: Date;
}

/**
 * The date an order was received from the customer: what the document says, and
 * failing that the moment it was entered into the system. The fallback is what
 * keeps an order without a printed date from falling out of the monthly ledger
 * entirely — it is always in *some* month, and the screens mark which orders
 * are dated by their intake rather than by the document.
 *
 * Cast in Asia/Jerusalem (Neon runs in UTC) so an order entered late at night
 * lands in the month it was actually entered, and `::text` so the driver hands
 * back "yyyy-mm-dd" like every other date in `LineRow`.
 */
export const receivedDateSql = sql<string>`coalesce(${orders.orderDate}, (${orders.createdAt} at time zone 'Asia/Jerusalem')::date)`;

/**
 * Every column a line editor may write, shared by the open-orders list and the
 * monthly ledger: both hand the same row to the edit sheet, and a field missing
 * from the row would be saved back as empty.
 */
const lineColumns = {
  lineId: orderLines.id,
  orderId: orders.id,
  orderNumber: orders.orderNumber,
  orderDate: orders.orderDate,
  receivedDate: sql<string>`${receivedDateSql}::text`,
  customerId: customers.id,
  customerName: customers.name,
  customerNote: customers.note,
  pn: orderLines.pn,
  sku: orderLines.sku,
  qty: orderLines.qty,
  qtySupplied: orderLines.qtySupplied,
  qtySuppliedSource: orderLines.qtySuppliedSource,
  unitPrice: orderLines.unitPrice,
  poNumber: orderLines.poNumber,
  supplier: orderLines.supplier,
  buyPrice: orderLines.buyPrice,
  shippingCost: orderLines.shippingCost,
  contractDueDate: orderLines.contractDueDate,
  deliveryUpdate: orderLines.deliveryUpdate,
  paymentMethod: orderLines.paymentMethod,
  bol: orderLines.bol,
  carrier: orderLines.carrier,
  bolSource: orderLines.bolSource,
  bolConfidence: orderLines.bolConfidence,
  shipmentStatus: orderLines.shipmentStatus,
  shipmentStatusAt: orderLines.shipmentStatusAt,
  shipmentStatusText: orderLines.shipmentStatusText,
  shipmentEta: orderLines.shipmentEta,
  deliveredAt: orderLines.deliveredAt,
  earlierShipments: orderLines.earlierShipments,
  buyPriceForeign: orderLines.buyPriceForeign,
  buyCurrency: orderLines.buyCurrency,
  fxRate: orderLines.fxRate,
  fxRateDate: orderLines.fxRateDate,
  fxRateSource: orderLines.fxRateSource,
  poUnitCost: orderLines.poUnitCost,
  poCurrency: orderLines.poCurrency,
  poQty: orderLines.poQty,
  priceDocType: orderLines.priceDocType,
  priceDocDate: orderLines.priceDocDate,
  notes: orderLines.notes,
  manualStatus: orderLines.manualStatus,
  isOpen: orderLines.isOpen,
  createdAt: orderLines.createdAt,
};

/**
 * Every line, or only the open ones. The dashboard and the bills-of-lading screen
 * both need the full set — the first to chart history, the second to let the
 * archive be toggled without a round-trip.
 *
 * Screens that show open **or** archive and never both should use getLineSet
 * instead, which does the split in SQL.
 */
export async function getLines(includeArchived: boolean): Promise<LineRow[]> {
  const rows = await db
    .select(lineColumns)
    .from(orderLines)
    .innerJoin(orders, eq(orderLines.orderId, orders.id))
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .where(includeArchived ? undefined : eq(orderLines.isOpen, true))
    .orderBy(asc(customers.name), desc(orderLines.createdAt), desc(orderLines.id));
  return rows;
}

/**
 * **Exactly one** of the two sets, for the open-orders screen — which shows either
 * open lines or the archive, never both. Loading both and hiding half in the
 * browser meant every page load shipped the whole (ever-growing) archive just to
 * filter it away again.
 */
export async function getLineSet(archived: boolean): Promise<LineRow[]> {
  const rows = await db
    .select(lineColumns)
    .from(orderLines)
    .innerJoin(orders, eq(orderLines.orderId, orders.id))
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .where(eq(orderLines.isOpen, !archived))
    .orderBy(asc(customers.name), desc(orderLines.createdAt), desc(orderLines.id));
  return rows;
}

/** The columns lineStatus() needs, plus the customer, for the header stat cards. */
export type OpenStatusRow = Pick<
  LineRow,
  | "customerName"
  | "manualStatus"
  | "bol"
  | "shipmentStatus"
  | "deliveryUpdate"
  | "notes"
  | "contractDueDate"
  | "qty"
  | "qtySupplied"
  | "qtySuppliedSource"
  | "earlierShipments"
>;

/**
 * Open lines, narrowed to just what the stat cards need.
 *
 * The "late" count depends on lineStatus(), whose priority rules must stay in one
 * place rather than being reimplemented in SQL — so the rows are still counted in
 * JS, but eleven columns of them instead of all twenty-five. Queried separately from
 * getLines so the cards keep showing open-line figures while the archive is on
 * screen.
 */
export async function getOpenStatusRows(): Promise<OpenStatusRow[]> {
  return db
    .select({
      customerName: customers.name,
      manualStatus: orderLines.manualStatus,
      bol: orderLines.bol,
      shipmentStatus: orderLines.shipmentStatus,
      deliveryUpdate: orderLines.deliveryUpdate,
      notes: orderLines.notes,
      contractDueDate: orderLines.contractDueDate,
      qty: orderLines.qty,
      qtySupplied: orderLines.qtySupplied,
      qtySuppliedSource: orderLines.qtySuppliedSource,
      earlierShipments: orderLines.earlierShipments,
    })
    .from(orderLines)
    .innerJoin(orders, eq(orderLines.orderId, orders.id))
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .where(eq(orderLines.isOpen, true));
}

export async function getMonthlyLines(year: number, month: number): Promise<LineRow[]> {
  const { from, to } = monthRange(year, month);
  const rows = await db
    .select(lineColumns)
    .from(orderLines)
    .innerJoin(orders, eq(orderLines.orderId, orders.id))
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .where(
      and(
        // Open and closed alike: a month's page is "what came in that month",
        // so an order received in August shows up in August even though nothing
        // has been delivered or closed yet. The view separates the two, and
        // profit stays "ממתין" on any line whose buy price is still unknown.
        //
        // A half-open range rather than extract(year/month from …), so the
        // comparison stays one expression per row instead of two. It cannot use
        // orders_order_date_idx — the coalesce in receivedDateSql makes it a
        // function over the column — but the month page reads a bounded slice
        // and a scan here is cheap.
        sql`${receivedDateSql} >= ${from}`,
        sql`${receivedDateSql} < ${to}`,
      ),
    )
    .orderBy(asc(customers.name), asc(receivedDateSql), asc(orderLines.id));
  return rows;
}

/** Months that have any order lines, as "yyyy-mm" strings, newest first. */
export async function getAvailableMonths(): Promise<string[]> {
  const ym = sql<string>`to_char(${receivedDateSql}, 'YYYY-MM')`;
  const rows = await db
    .select({ ym })
    .from(orders)
    .innerJoin(orderLines, eq(orderLines.orderId, orders.id))
    .groupBy(ym)
    .orderBy(desc(ym));
  return rows.map((r) => r.ym);
}

export interface BolWorklistRow {
  lineId: number;
  orderNumber: string;
  customer: string;
  pn: string | null;
  sku: string | null;
  poNumber: string | null;
  supplier: string | null;
  contractDueDate: string | null;
  /** Numbers the line already carries or a person took off it: not what is being looked for. */
  knownBols: string[];
}

/**
 * Open lines that still have no bill of lading — or whose goods are known to have been
 * supplied only in part, so the rest is waiting for a number of its own — each with the keys the external
 * tracking agent searches the mailbox by (PO number, P/N, order number,
 * supplier). This is what turns a blind inbox scan into a targeted lookup: the
 * agent is told which lines need a number and echoes back the lineId, so a match
 * is never guessed against the table.
 *
 * Lines already marked "הגיע" by hand need no tracking. Most urgent first, so a
 * partial run still covers the lines that matter.
 */
export async function getBolWorklist(): Promise<BolWorklistRow[]> {
  const rows = await db
    .select({
      bol: orderLines.bol,
      earlierShipments: orderLines.earlierShipments,
      dismissedBols: orderLines.dismissedBols,
      lineId: orderLines.id,
      orderNumber: orders.orderNumber,
      customer: customers.name,
      pn: orderLines.pn,
      sku: orderLines.sku,
      poNumber: orderLines.poNumber,
      supplier: orderLines.supplier,
      contractDueDate: orderLines.contractDueDate,
    })
    .from(orderLines)
    .innerJoin(orders, eq(orderLines.orderId, orders.id))
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .where(
      and(
        eq(orderLines.isOpen, true),
        // The second half is awaitsNextBol (lib/shipments), in SQL.
        sql`(coalesce(trim(${orderLines.bol}), '') = '' or (
          ${orderLines.qtySupplied} > 0
          and ${orderLines.qtySupplied} < ${orderLines.qty}
        ))`,
        sql`${orderLines.manualStatus} is distinct from 'הגיע'`,
      ),
    )
    .orderBy(sql`${orderLines.contractDueDate} asc nulls last`, asc(orderLines.id));
  return rows.map(({ bol, earlierShipments, dismissedBols, ...row }) => ({
    ...row,
    knownBols: [...lineBols({ bol, earlierShipments }), ...(dismissedBols ?? [])],
  }));
}

/**
 * Every line a tracking number could belong to, with the keys an email may quote
 * it by. Feeds resolveBolLine when a match arrives without a lineId — the agent
 * read a P/N in the mail and never saw our worklist.
 *
 * Closed lines and lines that already have a BOL are included on purpose: the
 * resolver needs to see them to answer "that line is closed" or "that number is
 * already there" instead of the useless "no match".
 */
export interface ShipmentWorklistRow {
  lineId: number;
  bol: string;
  carrier: string | null;
  orderNumber: string;
  customer: string;
  pn: string | null;
  poNumber: string | null;
  supplier: string | null;
  contractDueDate: string | null;
  shipmentStatus: string | null;
  shipmentStatusAt: Date | null;
  /** What the carrier said last time, so an unchanged reading is recognisable. */
  shipmentStatusText: string | null;
  shipmentEta: string | null;
  deliveredAt: string | null;
}

/**
 * The other half of the tracking loop: open lines that **have** a bill of lading
 * and whose shipment is not settled yet.
 *
 * getBolWorklist above answers "which lines still need a tracking number". This
 * one answers "which of the numbers we hold has not arrived yet" — the question
 * that has to be re-asked every run, and the one nothing used to ask. That gap is
 * why a bill of lading ended up standing in for arrival: no update ever came, so
 * the document was the only signal there was.
 *
 * Oldest observation first (`shipment_status_at nulls first`), so a run that only
 * gets through part of the list always spends its budget on the most stale rows —
 * and a shipment we have never checked outranks one checked this morning.
 *
 * A line whose goods came in several boxes gives one row per box still on its way,
 * all with the same `lineId` and each with its own `bol`.
 */
export async function getShipmentWorklist(limit = 200): Promise<ShipmentWorklistRow[]> {
  const rows = await db
    .select({
      earlierShipments: orderLines.earlierShipments,
      lineId: orderLines.id,
      bol: sql<string>`${orderLines.bol}`,
      carrier: orderLines.carrier,
      orderNumber: orders.orderNumber,
      customer: customers.name,
      pn: orderLines.pn,
      poNumber: orderLines.poNumber,
      supplier: orderLines.supplier,
      contractDueDate: orderLines.contractDueDate,
      shipmentStatus: orderLines.shipmentStatus,
      shipmentStatusAt: orderLines.shipmentStatusAt,
      shipmentStatusText: orderLines.shipmentStatusText,
      shipmentEta: orderLines.shipmentEta,
      deliveredAt: orderLines.deliveredAt,
    })
    .from(orderLines)
    .innerJoin(orders, eq(orderLines.orderId, orders.id))
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .where(
      and(
        eq(orderLines.isOpen, true),
        sql`coalesce(trim(${orderLines.bol}), '') <> ''`,
        sql`(coalesce(${orderLines.shipmentStatus}, '') <> 'delivered'
          or jsonb_array_length(coalesce(${orderLines.earlierShipments}, '[]'::jsonb)) > 0)`,
        // A line a human already closed by hand needs no more carrier lookups.
        sql`${orderLines.manualStatus} is distinct from 'הגיע'`,
      ),
    )
    .orderBy(asc(orderLines.id));

  const checkedAt = (row: ShipmentWorklistRow) => row.shipmentStatusAt?.getTime() ?? 0;
  return rows
    .flatMap(({ earlierShipments, ...row }): ShipmentWorklistRow[] => [
      row,
      ...(earlierShipments ?? []).map((s) => ({
        ...row,
        bol: s.bol,
        carrier: s.carrier,
        shipmentStatus: s.shipmentStatus,
        shipmentStatusAt: s.shipmentStatusAt ? new Date(s.shipmentStatusAt) : null,
        shipmentStatusText: s.shipmentStatusText,
        shipmentEta: s.shipmentEta,
        deliveredAt: s.deliveredAt,
      })),
    ])
    .filter((row) => row.shipmentStatus !== "delivered")
    .sort((a, b) => checkedAt(a) - checkedAt(b) || a.lineId - b.lineId)
    .slice(0, limit);
}

/**
 * Lines an uploaded purchase order's costs could belong to.
 *
 * Everything, open and closed — resolvePoLine needs to see a closed match so it
 * can say "only closed lines match" rather than "nothing matches", which are
 * different problems for whoever is reviewing.
 */
export async function getPoCandidateLines(): Promise<PoCandidateLine[]> {
  return db
    .select({
      lineId: orderLines.id,
      orderNumber: orders.orderNumber,
      customerName: customers.name,
      pn: orderLines.pn,
      sku: orderLines.sku,
      qty: orderLines.qty,
      poNumber: orderLines.poNumber,
      supplier: orderLines.supplier,
      buyPrice: orderLines.buyPrice,
      buyPriceForeign: orderLines.buyPriceForeign,
      buyCurrency: orderLines.buyCurrency,
      fxRateSource: orderLines.fxRateSource,
      poUnitCost: orderLines.poUnitCost,
      poCurrency: orderLines.poCurrency,
      isOpen: orderLines.isOpen,
    })
    .from(orderLines)
    .innerJoin(orders, eq(orderLines.orderId, orders.id))
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .orderBy(asc(orderLines.id));
}

export async function getBolCandidateLines(): Promise<BolCandidateLine[]> {
  const rows = await db
    .select({
      qty: orderLines.qty,
      qtySupplied: orderLines.qtySupplied,
      qtySuppliedSource: orderLines.qtySuppliedSource,
      earlierShipments: orderLines.earlierShipments,
      lineId: orderLines.id,
      orderNumber: orders.orderNumber,
      pn: orderLines.pn,
      sku: orderLines.sku,
      poNumber: orderLines.poNumber,
      supplier: orderLines.supplier,
      bol: orderLines.bol,
      isOpen: orderLines.isOpen,
      manualStatus: orderLines.manualStatus,
    })
    .from(orderLines)
    .innerJoin(orders, eq(orderLines.orderId, orders.id))
    .orderBy(asc(orderLines.id));
  return rows.map(({ qty, qtySupplied, qtySuppliedSource, earlierShipments, ...line }) => ({
    ...line,
    earlierBols: (earlierShipments ?? []).map((s) => s.bol),
    awaitsNext: awaitsNextBol({ ...line, qty, qtySupplied }),
    mayAdd: mayAddBol({ ...line, qty, qtySupplied, qtySuppliedSource }),
    invoicedInFull: isFullySupplied({ qty, qtySupplied }),
  }));
}

export interface SupplierInvoiceRow {
  id: number;
  supplier: string;
  invoiceNumber: string;
  invoiceDate: string | null;
  poNumber: string | null;
  orderId: number | null;
  orderNumber: string | null;
  customerName: string | null;
  amount: string | null;
  currency: string;
  notes: string | null;
  fileName: string | null;
  source: string;
  hasFile: boolean;
  createdAt: Date;
}

/**
 * Supplier invoices, newest document first. Deliberately never selects
 * `supplier_invoice_files.bytes` — the file is served by its own route.
 */
export async function getSupplierInvoices(): Promise<SupplierInvoiceRow[]> {
  return db
    .select({
      id: supplierInvoices.id,
      supplier: supplierInvoices.supplier,
      invoiceNumber: supplierInvoices.invoiceNumber,
      invoiceDate: supplierInvoices.invoiceDate,
      poNumber: supplierInvoices.poNumber,
      orderId: supplierInvoices.orderId,
      orderNumber: orders.orderNumber,
      customerName: customers.name,
      amount: supplierInvoices.amount,
      currency: supplierInvoices.currency,
      notes: supplierInvoices.notes,
      fileName: supplierInvoices.fileName,
      source: supplierInvoices.source,
      hasFile: sql<boolean>`${supplierInvoiceFiles.invoiceId} is not null`,
      createdAt: supplierInvoices.createdAt,
    })
    .from(supplierInvoices)
    .leftJoin(orders, eq(supplierInvoices.orderId, orders.id))
    .leftJoin(customers, eq(orders.customerId, customers.id))
    .leftJoin(supplierInvoiceFiles, eq(supplierInvoiceFiles.invoiceId, supplierInvoices.id))
    .orderBy(sql`${supplierInvoices.invoiceDate} desc nulls last`, desc(supplierInvoices.id));
}

/** The stored PDF for one invoice. Used only by the file-download route. */
export async function getSupplierInvoiceFile(invoiceId: number) {
  const rows = await db
    .select({
      bytes: supplierInvoiceFiles.bytes,
      mimeType: supplierInvoiceFiles.mimeType,
      fileName: supplierInvoices.fileName,
    })
    .from(supplierInvoiceFiles)
    .innerJoin(supplierInvoices, eq(supplierInvoices.id, supplierInvoiceFiles.invoiceId))
    .where(eq(supplierInvoiceFiles.invoiceId, invoiceId))
    .limit(1);
  return rows[0] ?? null;
}

export interface CourierInvoiceRow {
  id: number;
  courier: string;
  invoiceNumber: string;
  invoiceDate: string | null;
  amount: string | null;
  currency: string;
  notes: string | null;
  fileName: string | null;
  source: string;
  hasFile: boolean;
  /** What this invoice actually put on order lines — may differ from `amount`. */
  allocatedTotal: string | null;
  allocatedLines: number;
  /**
   * The document's own itemization as it was reviewed on approval: one entry per
   * shipment, each with the charges its total is made of. Empty for invoices
   * approved before this was kept — the allocations are still the record of money.
   */
  shipments: CourierShipmentInput[];
  createdAt: Date;
}

/**
 * Approved courier invoices, newest document first, each with what it charged to
 * order lines. Never selects `courier_invoice_files.bytes` — the file is served by
 * its own route.
 */
export async function getCourierInvoices(): Promise<CourierInvoiceRow[]> {
  const rows = await db
    .select({
      id: courierInvoices.id,
      courier: courierInvoices.courier,
      invoiceNumber: courierInvoices.invoiceNumber,
      invoiceDate: courierInvoices.invoiceDate,
      amount: courierInvoices.amount,
      currency: courierInvoices.currency,
      notes: courierInvoices.notes,
      fileName: courierInvoices.fileName,
      source: courierInvoices.source,
      hasFile: sql<boolean>`${courierInvoiceFiles.invoiceId} is not null`,
      allocatedTotal: sql<string | null>`sum(${courierInvoiceAllocations.amount})`,
      allocatedLines: sql<number>`count(${courierInvoiceAllocations.id})::int`,
      shipments: courierInvoices.shipments,
      createdAt: courierInvoices.createdAt,
    })
    .from(courierInvoices)
    .leftJoin(courierInvoiceFiles, eq(courierInvoiceFiles.invoiceId, courierInvoices.id))
    .leftJoin(courierInvoiceAllocations, eq(courierInvoiceAllocations.invoiceId, courierInvoices.id))
    // Grouping by the primary key is enough for Postgres to allow the other
    // courier_invoices columns; the files join contributes only its own key.
    .groupBy(courierInvoices.id, courierInvoiceFiles.invoiceId)
    .orderBy(sql`${courierInvoices.invoiceDate} desc nulls last`, desc(courierInvoices.id));
  return rows.map((row) => ({ ...row, shipments: readCourierShipments(row.shipments) }));
}

export interface CourierAllocationRow {
  id: number;
  invoiceId: number;
  lineId: number;
  amount: string;
  bol: string | null;
  description: string | null;
  orderNumber: string;
  customerName: string;
  pn: string | null;
  poNumber: string | null;
  orderDate: string | null;
  isOpen: boolean;
  /** The line's current shipping cost — the sum of all its allocations. */
  lineShippingCost: string | null;
}

/** Every allocation with the line it sits on, for the courier page to group by invoice. */
export async function getCourierAllocations(): Promise<CourierAllocationRow[]> {
  return db
    .select({
      id: courierInvoiceAllocations.id,
      invoiceId: courierInvoiceAllocations.invoiceId,
      lineId: courierInvoiceAllocations.lineId,
      amount: courierInvoiceAllocations.amount,
      bol: courierInvoiceAllocations.bol,
      description: courierInvoiceAllocations.description,
      orderNumber: orders.orderNumber,
      customerName: customers.name,
      pn: orderLines.pn,
      poNumber: orderLines.poNumber,
      orderDate: orders.orderDate,
      isOpen: orderLines.isOpen,
      lineShippingCost: orderLines.shippingCost,
    })
    .from(courierInvoiceAllocations)
    .innerJoin(orderLines, eq(orderLines.id, courierInvoiceAllocations.lineId))
    .innerJoin(orders, eq(orders.id, orderLines.orderId))
    .innerJoin(customers, eq(customers.id, orders.customerId))
    .orderBy(asc(courierInvoiceAllocations.invoiceId), asc(courierInvoiceAllocations.id));
}

export interface StagedCourierInvoiceRow {
  id: number;
  createdAt: Date;
  fileName: string | null;
  hasFile: boolean;
  payload: CourierInvoiceDraft;
}

/**
 * Courier invoices waiting for approval. Selects columns explicitly so the stored
 * PDF (which lives in the same row) is never dragged into the list.
 */
export async function getStagedCourierInvoices(): Promise<StagedCourierInvoiceRow[]> {
  const rows = await db
    .select({
      id: stagedCourierInvoices.id,
      createdAt: stagedCourierInvoices.createdAt,
      fileName: stagedCourierInvoices.fileName,
      hasFile: sql<boolean>`${stagedCourierInvoices.bytes} is not null`,
      payload: stagedCourierInvoices.payload,
    })
    .from(stagedCourierInvoices)
    .orderBy(desc(stagedCourierInvoices.createdAt), desc(stagedCourierInvoices.id));
  return rows.map((row) => ({ ...row, payload: readCourierDraft(row.payload) }));
}

/**
 * A staged payload was written through courierInvoiceDraft — but not necessarily
 * through today's version of it: a row staged before shipments carried `charges`
 * has no such field. Reading it back through the schema is what fills the defaults
 * in, so the review UI never meets a half-shaped draft it will crash on.
 */
export function readCourierDraft(payload: unknown): CourierInvoiceDraft {
  const parsed = courierInvoiceDraft.safeParse(payload);
  if (parsed.success) return parsed.data;

  // Can't-happen: every staged row went in through the schema. Keep the pending
  // list renderable rather than losing it all to one unreadable row, and say so
  // instead of showing shipments nobody can trust.
  const raw = asDraftish(payload);
  return {
    courier: raw.courier ?? "",
    invoiceNumber: raw.invoiceNumber ?? "",
    invoiceDate: raw.invoiceDate ?? null,
    amount: raw.amount ?? null,
    currency: raw.currency ?? "ILS",
    notes: raw.notes ?? null,
    fileName: raw.fileName ?? null,
    shipments: [],
    warnings: [
      ...(Array.isArray(raw.warnings) ? raw.warnings : []),
      "הנתונים השמורים של החשבונית לא נקראו במלואם — יש להזין את המשלוחים מול המסמך",
    ],
  };
}

function asDraftish(payload: unknown): Partial<CourierInvoiceDraft> {
  return payload !== null && typeof payload === "object" && !Array.isArray(payload)
    ? (payload as Partial<CourierInvoiceDraft>)
    : {};
}

/**
 * The shipment list stored on an approved invoice, read back through the schema so
 * a row written before `charges` existed still comes out well-shaped. Null/absent
 * (invoices approved before the column existed) means "the document's own
 * itemization was not kept" — the allocations are still there.
 */
export function readCourierShipments(stored: unknown): CourierShipmentInput[] {
  if (!Array.isArray(stored)) return [];
  const parsed = z.array(courierShipmentInput).safeParse(stored);
  return parsed.success ? parsed.data : [];
}

/** The stored PDF for one approved courier invoice. Used only by the file route. */
export async function getCourierInvoiceFile(invoiceId: number) {
  const rows = await db
    .select({
      bytes: courierInvoiceFiles.bytes,
      mimeType: courierInvoiceFiles.mimeType,
      fileName: courierInvoices.fileName,
    })
    .from(courierInvoiceFiles)
    .innerJoin(courierInvoices, eq(courierInvoices.id, courierInvoiceFiles.invoiceId))
    .where(eq(courierInvoiceFiles.invoiceId, invoiceId))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * The stored PDF of a pending courier invoice — the reviewer needs to read the
 * document while deciding which lines it covers.
 */
export async function getStagedCourierInvoiceFile(stagedId: number) {
  const rows = await db
    .select({
      bytes: stagedCourierInvoices.bytes,
      mimeType: stagedCourierInvoices.mimeType,
      fileName: stagedCourierInvoices.fileName,
    })
    .from(stagedCourierInvoices)
    .where(eq(stagedCourierInvoices.id, stagedId))
    .limit(1);
  const row = rows[0];
  if (!row?.bytes) return null;
  return { bytes: row.bytes, mimeType: row.mimeType, fileName: row.fileName };
}

/**
 * Lines a courier charge can be attached to — open and closed alike, because the
 * shipping cost of a closed line is exactly what the monthly summary needs.
 * Deliberately narrow: these fields are the matcher's input and the picker's
 * labels, nothing more.
 */
export async function getCourierLineOptions(): Promise<CourierLineOption[]> {
  return db
    .select({
      lineId: orderLines.id,
      orderNumber: orders.orderNumber,
      customerName: customers.name,
      pn: orderLines.pn,
      poNumber: orderLines.poNumber,
      // The supplier key's other half. Selected here rather than joined later
      // because matching runs on this exact row set — see matchShipmentsToLines.
      supplier: orderLines.supplier,
      bol: orderLines.bol,
      earlierShipments: orderLines.earlierShipments,
      shippingCost: orderLines.shippingCost,
      orderDate: orders.orderDate,
      isOpen: orderLines.isOpen,
      // What a shared shipment's cost is split by — see valueWeights.
      qty: orderLines.qty,
      unitPrice: orderLines.unitPrice,
      buyPrice: orderLines.buyPrice,
    })
    .from(orderLines)
    .innerJoin(orders, eq(orderLines.orderId, orders.id))
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .orderBy(sql`${orders.orderDate} desc nulls last`, desc(orderLines.id));
}

/** Orders an invoice can be attached to, newest first. */
export async function getOrderOptions() {
  return db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      customerName: customers.name,
      orderDate: orders.orderDate,
    })
    .from(orders)
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .orderBy(sql`${orders.orderDate} desc nulls last`, desc(orders.id));
}

export interface ActivityRow {
  id: number;
  entity: string;
  entityId: number | null;
  action: string;
  createdAt: Date;
}

/**
 * The last few audited writes, for the dashboard's activity panel. Deliberately
 * without `diff` — the panel says what happened, and the audit row itself is where
 * anyone goes for what exactly changed.
 */
export async function getRecentActivity(limit = 8): Promise<ActivityRow[]> {
  return db
    .select({
      id: auditLog.id,
      entity: auditLog.entity,
      entityId: auditLog.entityId,
      action: auditLog.action,
      createdAt: auditLog.createdAt,
    })
    .from(auditLog)
    .orderBy(desc(auditLog.id))
    .limit(limit);
}

export async function getCustomers() {
  return db.select().from(customers).orderBy(asc(customers.name));
}

export async function getStagedOrders() {
  return db.select().from(stagedOrders).orderBy(desc(stagedOrders.createdAt));
}

export async function findDuplicateOrder(orderNumber: string, customerName: string) {
  const rows = await db
    .select({ id: orders.id })
    .from(orders)
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .where(and(eq(orders.orderNumber, orderNumber), eq(customers.name, customerName)))
    .limit(1);
  return rows[0] ?? null;
}

// ---------------------------------------------------------------------------
// Supplier mail about purchase orders (see lib/mail-updates)
// ---------------------------------------------------------------------------

/** Every line that carries a PO number — the set a mail update may attach to. */
export async function getPoLineKeys(): Promise<{ poNumber: string; isOpen: boolean }[]> {
  return db
    .select({ poNumber: sql<string>`${orderLines.poNumber}`, isOpen: orderLines.isOpen })
    .from(orderLines)
    .where(sql`coalesce(trim(${orderLines.poNumber}), '') <> ''`);
}

export interface PoWatchLine {
  lineId: number;
  orderNumber: string;
  customer: string;
  pn: string | null;
  qty: string | null;
  bol: string | null;
  /** Numbers of earlier shipments on the line, when it came in several. */
  earlierBols: string[];
  contractDueDate: string | null;
  shipmentStatus: string | null;
}

export interface PoWatchEntry {
  poNumber: string;
  supplier: string | null;
  lines: PoWatchLine[];
  /** Earliest contractual due date among the lines — the urgency of the order. */
  dueDate: string | null;
  /** Mails already recorded for this PO, so a run can skip what it reported before. */
  recordedEmailIds: string[];
}

/**
 * The purchase orders worth watching the mailbox for: every PO number on an open
 * line, with its lines and the mails already recorded against it. Most urgent
 * first, so a partial run covers what matters.
 */
export async function getPoWatchlist(): Promise<PoWatchEntry[]> {
  const rows = await db
    .select({
      lineId: orderLines.id,
      poNumber: sql<string>`${orderLines.poNumber}`,
      supplier: orderLines.supplier,
      orderNumber: orders.orderNumber,
      customer: customers.name,
      pn: orderLines.pn,
      qty: orderLines.qty,
      bol: orderLines.bol,
      earlierShipments: orderLines.earlierShipments,
      contractDueDate: orderLines.contractDueDate,
      shipmentStatus: orderLines.shipmentStatus,
    })
    .from(orderLines)
    .innerJoin(orders, eq(orderLines.orderId, orders.id))
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .where(
      and(
        eq(orderLines.isOpen, true),
        sql`coalesce(trim(${orderLines.poNumber}), '') <> ''`,
        sql`${orderLines.manualStatus} is distinct from 'הגיע'`,
      ),
    )
    .orderBy(asc(orderLines.id));

  const byKey = new Map<string, PoWatchEntry>();
  for (const row of rows) {
    const k = poKey(row.poNumber);
    let entry = byKey.get(k);
    if (!entry) {
      entry = {
        poNumber: row.poNumber,
        supplier: row.supplier,
        lines: [],
        dueDate: null,
        recordedEmailIds: [],
      };
      byKey.set(k, entry);
    }
    entry.supplier ??= row.supplier;
    entry.lines.push({
      lineId: row.lineId,
      orderNumber: row.orderNumber,
      customer: row.customer,
      pn: row.pn,
      qty: row.qty,
      bol: row.bol,
      earlierBols: (row.earlierShipments ?? []).map((s) => s.bol),
      contractDueDate: row.contractDueDate,
      shipmentStatus: row.shipmentStatus,
    });
    if (row.contractDueDate && (!entry.dueDate || row.contractDueDate < entry.dueDate)) {
      entry.dueDate = row.contractDueDate;
    }
  }

  if (byKey.size > 0) {
    const since = new Date(Date.now() - 90 * 86_400_000);
    const recorded = await db
      .select({ poNumber: mailUpdates.poNumber, messageId: mailUpdates.messageId })
      .from(mailUpdates)
      .where(and(gte(mailUpdates.createdAt, since), ne(mailUpdates.kind, "buy_price")));
    for (const r of recorded) {
      const entry = byKey.get(poKey(r.poNumber));
      if (entry && !entry.recordedEmailIds.includes(r.messageId)) {
        entry.recordedEmailIds.push(r.messageId);
      }
    }
  }

  return [...byKey.values()].sort(
    (a, b) =>
      (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") ||
      a.poNumber.localeCompare(b.poNumber),
  );
}

export interface MailUpdateLine {
  lineId: number;
  orderNumber: string;
  customerName: string;
  pn: string | null;
  bol: string | null;
  earlierShipments: EarlierShipment[] | null;
  isOpen: boolean;
}

export interface MailUpdateRow {
  id: number;
  messageId: string;
  threadId: string | null;
  poNumber: string;
  kind: string;
  subject: string | null;
  sender: string | null;
  receivedAt: string | null;
  quote: string | null;
  bol: string | null;
  newDate: string | null;
  source: string;
  handledAt: Date | null;
  createdAt: Date;
  supplier: string | null;
  /** The order lines on this purchase order, looked up now rather than stored. */
  lines: MailUpdateLine[];
}

/**
 * Recorded updates, newest mail first, each with the lines its PO is on: every
 * one still waiting for someone — however old, since those are what the dashboard
 * counts — and the most recent `handledLimit` that were dealt with, for history.
 */
export async function getMailUpdates(
  opts: { handledLimit?: number; unhandledOnly?: boolean; limit?: number } = {},
): Promise<MailUpdateRow[]> {
  const newestFirst = [
    sql`${mailUpdates.receivedAt} desc nulls last`,
    desc(mailUpdates.id),
  ] as const;
  const [open, handled] = await Promise.all([
    opts.limit
      ? db
          .select()
          .from(mailUpdates)
          .where(isNull(mailUpdates.handledAt))
          .orderBy(...newestFirst)
          .limit(opts.limit)
      : db.select().from(mailUpdates).where(isNull(mailUpdates.handledAt)).orderBy(...newestFirst),
    opts.unhandledOnly
      ? Promise.resolve([])
      : db
          .select()
          .from(mailUpdates)
          .where(isNotNull(mailUpdates.handledAt))
          .orderBy(...newestFirst)
          .limit(opts.handledLimit ?? 300),
  ]);
  const updates = [...open, ...handled];
  if (updates.length === 0) return [];

  const lines = await db
    .select({
      lineId: orderLines.id,
      poNumber: sql<string>`${orderLines.poNumber}`,
      supplier: orderLines.supplier,
      orderNumber: orders.orderNumber,
      customerName: customers.name,
      pn: orderLines.pn,
      bol: orderLines.bol,
      earlierShipments: orderLines.earlierShipments,
      isOpen: orderLines.isOpen,
    })
    .from(orderLines)
    .innerJoin(orders, eq(orderLines.orderId, orders.id))
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .where(sql`coalesce(trim(${orderLines.poNumber}), '') <> ''`)
    .orderBy(asc(orderLines.id));

  const byKey = new Map<string, typeof lines>();
  for (const line of lines) {
    const k = poKey(line.poNumber);
    const list = byKey.get(k);
    if (list) list.push(line);
    else byKey.set(k, [line]);
  }

  return updates.map((u) => {
    const onPo = byKey.get(poKey(u.poNumber)) ?? [];
    return {
      ...u,
      supplier: onPo.find((l) => l.supplier)?.supplier ?? null,
      lines: onPo.map(({ lineId, orderNumber, customerName, pn, bol, earlierShipments, isOpen }) => ({
        lineId,
        orderNumber,
        customerName,
        pn,
        bol,
        earlierShipments,
        isOpen,
      })),
    };
  });
}

/** How many updates of each kind nobody has marked as handled — the dashboard's alerts. */
export async function getUnhandledMailUpdateCounts(): Promise<MailUpdateCounts> {
  const rows = await db
    .select({ kind: mailUpdates.kind, count: sql<number>`count(*)::int` })
    .from(mailUpdates)
    .where(isNull(mailUpdates.handledAt))
    .groupBy(mailUpdates.kind);
  const counts = emptyMailUpdateCounts();
  for (const row of rows) if (isMailUpdateKind(row.kind)) counts[row.kind] = row.count;
  return counts;
}

/**
 * The newest cached representative rate per currency — a reference for comparing
 * a hand-typed shekel price with a foreign purchase order (lib/po-compare), never
 * for converting anything. Kept fresh by refreshReferenceRates.
 */
export async function getReferenceRates(): Promise<Record<string, number>> {
  const rows = await db
    .selectDistinctOn([fxRates.currency], { currency: fxRates.currency, rate: fxRates.rate })
    .from(fxRates)
    .orderBy(fxRates.currency, desc(fxRates.rateDate));
  const out: Record<string, number> = {};
  for (const row of rows) {
    const rate = Number(row.rate);
    if (Number.isFinite(rate) && rate > 0) out[row.currency] = rate;
  }
  return out;
}
