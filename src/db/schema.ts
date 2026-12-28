import {
  boolean,
  customType,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import type { EarlierShipment } from "../lib/shipments";

/** drizzle has no built-in bytea; the driver hands Buffers both ways. */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

export const customers = pgTable("customers", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().unique(),
  note: text("note"),
});

export const orders = pgTable(
  "orders",
  {
    id: serial("id").primaryKey(),
    orderNumber: text("order_number").notNull(),
    customerId: integer("customer_id")
      .notNull()
      .references(() => customers.id),
    orderDate: date("order_date"),
    sourceFormat: text("source_format").notNull().default("manual"), // 'standard' | 'mod' | 'manual'
    sourceFile: text("source_file"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("orders_number_customer_unique").on(t.orderNumber, t.customerId),
    index("orders_customer_id_idx").on(t.customerId),
    // Monthly ledger filters on a date range (see getMonthlyLines).
    index("orders_order_date_idx").on(t.orderDate),
  ],
);

export const orderLines = pgTable(
  "order_lines",
  {
    id: serial("id").primaryKey(),
    orderId: integer("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    lineNo: integer("line_no").notNull().default(1),
    pn: text("pn"),
    sku: text("sku"),
    qty: numeric("qty"), // כמות מוזמנת — what every value and profit figure multiplies by
    // How much of `qty` the supplier has supplied so far. NULL is "nobody said",
    // which is not the same as 0. Feeds the row colour (lib/supplied-qty,
    // lib/status) and never the money.
    qtySupplied: numeric("qty_supplied"),
    // Who said so: 'document' is the sum of the supplier's invoices and follows
    // them; 'manual' is a person's figure, which no run replaces.
    qtySuppliedSource: text("qty_supplied_source"), // NULL | 'manual' | 'document'
    unitPrice: numeric("unit_price"),
    poNumber: text("po_number"),
    supplier: text("supplier"),
    buyPrice: numeric("buy_price"),
    shippingCost: numeric("shipping_cost"),
    contractDueDate: date("contract_due_date"),
    deliveryUpdate: text("delivery_update"),
    paymentMethod: text("payment_method"),
    bol: text("bol"),
    carrier: text("carrier"),
    // Provenance for `bol`: 'auto' when the tracking agent filled it, 'manual'
    // once a human typed or corrected it. Lets the UI flag unreviewed values.
    bolSource: text("bol_source"), // NULL | 'auto' | 'manual'
    bolConfidence: numeric("bol_confidence"), // 0..1, only meaningful for 'auto'
    // Machine-readable shipment state, normalized from what the carrier reports.
    // `delivery_update` above keeps the raw text a human reads; this column is
    // what decides colour — **it, and not `bol`, is what makes a row green.** A
    // bill of lading only means a box left a warehouse.
    shipmentStatus: text("shipment_status"), // NULL (unknown) | see SHIPMENT_STATUSES
    shipmentStatusAt: timestamp("shipment_status_at", { withTimezone: true }),
    // The carrier's own wording for that state — "In transit - Departed Facility,
    // Cologne", "Delivered - Signed for by: E.LEVI". Refreshed on every check.
    //
    // Separate from `delivery_update` because the two have opposite lifecycles,
    // and sharing one column silently lost this text: `delivery_update` is a
    // person's note, so an unattended run may only fill it while it is empty —
    // which meant the first status a shipment ever reported was the last one the
    // screen ever showed, while every later reading was dropped. The enum above
    // kept moving, the prose did not. A field that must be replaced twice a day
    // cannot live behind a rule designed to protect something written once.
    shipmentStatusText: text("shipment_status_text"),
    shipmentEta: date("shipment_eta"),
    // The shipments before the one `bol` names, when the goods came in several
    // boxes. Each keeps its own tracking state — see lib/shipments.
    earlierShipments: jsonb("earlier_shipments").$type<EarlierShipment[]>(),
    // Numbers a person took off this line. An unattended run may not put them back:
    // the mail they came from is still in the mailbox.
    dismissedBols: jsonb("dismissed_bols").$type<string[]>(),
    // The date the carrier says the goods were handed over. Distinct from
    // shipment_status_at, which is when *we looked* — and it is this date, not
    // ours, that picks the representative exchange rate below.
    deliveredAt: date("delivered_at"),
    // Purchase orders are priced in a foreign currency — dollars mostly, but euros
    // and pounds too — while everything else in this table is shekels. buy_price
    // stays the shekel figure the whole app already sums; these record where it
    // came from, so the number is auditable instead of being re-derived at display
    // time with whatever rate is current.
    buyPriceForeign: numeric("buy_price_foreign"), // unit price in buy_currency, unconverted
    buyCurrency: text("buy_currency"), // NULL | 'USD' | 'EUR' | 'GBP' (see lib/currency)
    fxRate: numeric("fx_rate"), // ILS per 1 unit of buy_currency, as published
    fxRateDate: date("fx_rate_date"), // the day that rate was published (see fx.ts)
    fxRateSource: text("fx_rate_source"), // NULL | 'boi' | 'manual' | 'document'
    /**
     * @deprecated Dollars-only predecessor of buy_price_foreign + buy_currency.
     * Migration 0009 copied it across; nothing reads or writes it any more. Kept
     * declared (not dropped) so the deployment that is still serving while the
     * next one builds does not lose a column it selects. Safe to drop later.
     */
    legacyBuyPriceUsd: numeric("buy_price_usd"),
    // What **our purchase order** said, exactly as the document printed it, kept
    // apart from the fields above. The office still types quantities and prices by
    // hand; these are the supplier order to compare that typing against
    // (lib/po-compare). Written only by the purchase-order upload, never edited.
    poUnitCost: numeric("po_unit_cost"),
    poCurrency: text("po_currency"), // 'USD' | 'EUR' | 'GBP' | 'ILS'
    poQty: numeric("po_qty"),
    // Who set buy_price_foreign: 'document' (a supplier document or our own purchase
    // order) or 'manual'. NULL is a price from before this column existed; it counts
    // as a person's unless it is exactly what the purchase-order upload recorded
    // (see priceOwner in lib/purchase-price). fx_rate_source answers the same
    // question for the shekel figure.
    buyForeignSource: text("buy_foreign_source"), // NULL | 'manual' | 'document'
    // The supplier document that governs this line's price, and its date — which is
    // what dates the exchange rate, ahead of delivered_at. Any type but 'invoice'
    // means the conversion is provisional.
    priceDocType: text("price_doc_type"), // NULL | see PRICE_DOC_TYPES
    priceDocDate: date("price_doc_date"),
    // 'supplier' when shipping_cost came off a supplier invoice; NULL when it was
    // typed by hand or is the sum of courier allocations.
    shippingCostSource: text("shipping_cost_source"),
    notes: text("notes"),
    manualStatus: text("manual_status"), // NULL | 'הגיע' | 'סופק חלקי' | 'מאחר'
    isOpen: boolean("is_open").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (t) => [
    // The FK Postgres does not index for us — used by every join and by the
    // "delete the order when its last line goes" check in deleteLine.
    index("order_lines_order_id_idx").on(t.orderId),
    // Open/archived split (getLines) and the BOL worklist's due-date ordering.
    index("order_lines_open_due_idx").on(t.isOpen, t.contractDueDate),
    // The in-the-air filter on the bills-of-lading screen, and the twice-daily
    // status worklist: open lines whose shipment is not settled yet, oldest
    // observation first.
    index("order_lines_shipment_idx").on(t.isOpen, t.shipmentStatus),
    index("order_lines_status_checked_idx").on(t.isOpen, t.shipmentStatusAt),
  ],
);

export const stagedOrders = pgTable("staged_orders", {
  id: serial("id").primaryKey(),
  payload: jsonb("payload").notNull(), // { customer, orderNumber, orderDate, sourceFormat, sourceFile, lines: [...] }
  // Things a human should double-check before approving (blurred field, total
  // mismatch, missing order date). Kept out of `payload` because `payload` is
  // both the documented API contract and what the review card sends back after
  // editing — warnings are provenance, not editable order data.
  warnings: jsonb("warnings").$type<string[]>(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Supplier invoices — the documents the buy prices come from. Added by hand or
 * from a PDF that Claude read; either way one row per invoice, editable after
 * the fact (no staging step, unlike orders, which fan out into many lines).
 *
 * `order_id` is the loose link back to what the invoice is for. It is nullable
 * and `set null` on delete: an invoice is a record of money owed and must
 * survive the order it referenced.
 */
export const supplierInvoices = pgTable(
  "supplier_invoices",
  {
    id: serial("id").primaryKey(),
    supplier: text("supplier").notNull(),
    invoiceNumber: text("invoice_number").notNull(),
    invoiceDate: date("invoice_date"),
    poNumber: text("po_number"), // our PO as quoted by the supplier
    orderId: integer("order_id").references(() => orders.id, { onDelete: "set null" }),
    amount: numeric("amount"), // invoice total as printed on the document
    currency: text("currency").notNull().default("ILS"),
    notes: text("notes"),
    fileName: text("file_name"),
    source: text("source").notNull().default("manual"), // 'manual' | 'extracted'
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  // Same guard as orders: the pair identifies the document, so entering it
  // twice fails instead of silently duplicating a payable.
  (t) => [unique("supplier_invoices_number_supplier_unique").on(t.supplier, t.invoiceNumber)],
);

/**
 * The uploaded PDF itself, in a table of its own so that listing invoices
 * cannot accidentally select megabytes of file data.
 */
export const supplierInvoiceFiles = pgTable("supplier_invoice_files", {
  invoiceId: integer("invoice_id")
    .primaryKey()
    .references(() => supplierInvoices.id, { onDelete: "cascade" }),
  mimeType: text("mime_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  bytes: bytea("bytes").notNull(),
});

/**
 * Courier invoices — what the shipping companies (בלדרים) charge us.
 *
 * A supplier invoice is only recorded; a courier invoice has to *land* somewhere:
 * its money is the `shipping_cost` of the lines it shipped, and that is what the
 * monthly summary subtracts to get profit. Which is why this one gets a staging
 * step and supplier invoices do not — an invoice enters the ledger only after a
 * human said which lines it paid for. Until then it sits in
 * `staged_courier_invoices` and no `courier_invoices` row exists.
 */
export const stagedCourierInvoices = pgTable("staged_courier_invoices", {
  id: serial("id").primaryKey(),
  // CourierInvoiceDraft (lib/validation): header + shipments, each shipment
  // already matched to a line where the tracking number gave it away.
  payload: jsonb("payload").notNull(),
  fileName: text("file_name"),
  mimeType: text("mime_type"),
  sizeBytes: integer("size_bytes"),
  // The uploaded PDF travels with the pending row so approving it does not need
  // a second upload. Never selected when listing — see getStagedCourierInvoices.
  bytes: bytea("bytes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const courierInvoices = pgTable(
  "courier_invoices",
  {
    id: serial("id").primaryKey(),
    courier: text("courier").notNull(), // חברת השילוח / הבלדר
    invoiceNumber: text("invoice_number").notNull(),
    invoiceDate: date("invoice_date"),
    amount: numeric("amount"), // invoice total as printed on the document
    currency: text("currency").notNull().default("ILS"),
    notes: text("notes"),
    // CourierShipmentInput[] (lib/validation): the reviewed shipment list, each
    // with the charges the document said its total is made of. The allocations
    // table records where the money *went*; this records what the document *said*,
    // and it is the only thing left that can explain a shipping cost of 531.78 as
    // "customs fees + clearance + VAT" once the staged row is gone. Null on
    // invoices approved before it existed.
    shipments: jsonb("shipments"),
    fileName: text("file_name"),
    source: text("source").notNull().default("manual"), // 'manual' | 'extracted'
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (t) => [unique("courier_invoices_number_courier_unique").on(t.courier, t.invoiceNumber)],
);

export const courierInvoiceFiles = pgTable("courier_invoice_files", {
  invoiceId: integer("invoice_id")
    .primaryKey()
    .references(() => courierInvoices.id, { onDelete: "cascade" }),
  mimeType: text("mime_type").notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  bytes: bytea("bytes").notNull(),
});

/**
 * How much of a courier invoice belongs to one order line. These rows are the
 * source of truth behind `order_lines.shipping_cost`: it is always the sum of a
 * line's allocations, so deleting the invoice takes its cost back out of the
 * monthly profit instead of leaving an unexplained number behind.
 *
 * One row per (invoice, line) — a document that lists the same line twice is
 * summed into a single allocation on approval, so the sum stays well defined.
 */
export const courierInvoiceAllocations = pgTable(
  "courier_invoice_allocations",
  {
    id: serial("id").primaryKey(),
    invoiceId: integer("invoice_id")
      .notNull()
      .references(() => courierInvoices.id, { onDelete: "cascade" }),
    lineId: integer("line_id")
      .notNull()
      .references(() => orderLines.id, { onDelete: "cascade" }),
    amount: numeric("amount").notNull(),
    bol: text("bol"), // the tracking number on the invoice that matched this line
    description: text("description"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("courier_allocations_invoice_line_unique").on(t.invoiceId, t.lineId)],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: serial("id").primaryKey(),
    entity: text("entity").notNull(),
    entityId: integer("entity_id"),
    action: text("action").notNull(),
    // Who caused it: 'user' (the shared login), 'agent:<name>' for an automated
    // writer, 'anon' for pre-login events. Ready for real multi-user auth.
    actor: text("actor"),
    diff: jsonb("diff"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("audit_log_entity_idx").on(t.entity, t.entityId, t.createdAt)],
);

/**
 * Representative exchange rates (שער יציג) as the Bank of Israel published them.
 *
 * A cache, not a source of truth: the rate that a line was actually converted at
 * is snapshotted onto the line itself (order_lines.fx_rate). This table exists so
 * a run does not re-ask the Bank of Israel for a day it already knows, and so a
 * rate stays available after the fact even if the upstream series moves.
 *
 * One row per published day — the rate is published once per business day and not
 * at all on weekends and holidays, which is why the lookup asks for "the last rate
 * on or before" a date rather than for the date itself (see src/lib/fx.ts).
 */
export const fxRates = pgTable(
  "fx_rates",
  {
    id: serial("id").primaryKey(),
    currency: text("currency").notNull(), // 'USD'
    rateDate: date("rate_date").notNull(), // the day the rate was published for
    rate: numeric("rate").notNull(), // ILS per 1 unit of `currency`
    source: text("source").notNull().default("boi"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("fx_rates_currency_date_unique").on(t.currency, t.rateDate),
    // The lookup is always "newest rate at or before this date, for this currency".
    index("fx_rates_currency_date_idx").on(t.currency, t.rateDate),
  ],
);

/**
 * What suppliers wrote to us about a purchase order: a bill of lading, a delayed
 * delivery, a request for payment.
 *
 * One row per (mail, PO, kind). The PO number is the key because it is the one
 * identifier a supplier's mail reliably quotes — the lines it belongs to are
 * looked up by it at display time, so a PO that gains a line later still shows
 * its history. Rows come from two readers: the mailbox scan in the app
 * (`source = 'sync'`, lib/mail-updates-sync) and the scheduled Claude task via
 * MCP (`source = 'agent'`). Both insert with `on conflict do nothing`, so a mail
 * is reported once however many times it is read.
 *
 * `handled_at` is the only thing a person changes: the dashboard counts what is
 * still unhandled.
 */
export const mailUpdates = pgTable(
  "mail_updates",
  {
    id: serial("id").primaryKey(),
    messageId: text("message_id").notNull(),
    threadId: text("thread_id"),
    poNumber: text("po_number").notNull(),
    kind: text("kind").notNull(), // see MAIL_UPDATE_KINDS in lib/mail-updates
    subject: text("subject"),
    sender: text("sender"),
    receivedAt: date("received_at"),
    /** The sentence that made it this kind — what a person reads instead of the mail. */
    quote: text("quote"),
    /** For kind 'bol': the tracking number the mail carried. */
    bol: text("bol"),
    /** For kind 'delay': the new date the supplier gave, when it gave one. */
    newDate: date("new_date"),
    source: text("source").notNull().default("sync"), // 'sync' | 'agent'
    handledAt: timestamp("handled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("mail_updates_message_po_kind_unique").on(t.messageId, t.poNumber, t.kind),
    index("mail_updates_handled_idx").on(t.handledAt, t.createdAt),
    index("mail_updates_po_idx").on(t.poNumber),
  ],
);

/**
 * Supplier documents that state a purchase price — invoices, pro-formas, order
 * confirmations and our own purchase orders — as the nightly price task read them
 * from the mailbox. One row per document, kept exactly as reported: which document
 * governs a line, and the price it gives, are recomputed from these rows
 * (lib/purchase-price), so a run can be repeated without changing anything.
 */
export const purchaseDocuments = pgTable(
  "purchase_documents",
  {
    id: serial("id").primaryKey(),
    /** Type, number, date and purchase orders — what makes a re-sent document the same one. */
    identity: text("identity").notNull(),
    docType: text("doc_type").notNull(),
    docNumber: text("doc_number"),
    docDate: date("doc_date").notNull(),
    supplier: text("supplier"),
    currency: text("currency").notNull(),
    items: jsonb("items").notNull(), // PriceDocItem[]
    charges: jsonb("charges").notNull(), // PriceDocCharge[]
    totalBeforeVat: numeric("total_before_vat"),
    // Resolved once for doc_date and then fixed, so the shekel figures cannot drift.
    fxRate: numeric("fx_rate"),
    fxRateDate: date("fx_rate_date"),
    emailId: text("email_id").notNull(),
    threadId: text("thread_id"),
    subject: text("subject"),
    sender: text("sender"),
    receivedAt: date("received_at"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("purchase_documents_identity_unique").on(t.identity)],
);

/**
 * Failed login attempts, for the brute-force lock in src/lib/login-throttle.ts.
 * A row per failure; an IP's rows are cleared on a successful login and aged out
 * of the counting window otherwise, so the table stays small.
 */
export const loginAttempts = pgTable(
  "login_attempts",
  {
    id: serial("id").primaryKey(),
    ip: text("ip").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("login_attempts_ip_created_idx").on(t.ip, t.createdAt)],
);

export type Customer = typeof customers.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type OrderLine = typeof orderLines.$inferSelect;
export type StagedOrder = typeof stagedOrders.$inferSelect;
export type SupplierInvoice = typeof supplierInvoices.$inferSelect;
export type CourierInvoice = typeof courierInvoices.$inferSelect;
export type CourierInvoiceAllocation = typeof courierInvoiceAllocations.$inferSelect;
export type FxRate = typeof fxRates.$inferSelect;
export type MailUpdate = typeof mailUpdates.$inferSelect;
export type PurchaseDocument = typeof purchaseDocuments.$inferSelect;
