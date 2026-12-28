/**
 * Recording the supplier documents the nightly price task read, and putting the
 * prices they state on the order lines.
 *
 * Two steps kept apart on purpose. A document is stored once, as reported. The
 * prices are then *recomputed* from everything stored for the purchase order, so
 * the same refresh serves a new document, a document sent twice, a rate that was
 * not published yet, and a manual price somebody just cleared — and running it
 * again changes nothing.
 *
 * What a person typed is never replaced (priceOwner). Whatever needs a person —
 * a gap against a manual price, a jump of more than 10%, a document that is not
 * clear — goes to `mail_updates` as 'buy_price', once per document and purchase
 * order, which is what puts it on the dashboard and on /updates.
 */

import { eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { receivedDateSql } from "@/db/queries";
import {
  courierInvoiceAllocations,
  customers,
  mailUpdates,
  orderLines,
  orders,
  purchaseDocuments,
  type OrderLine,
  type PurchaseDocument,
} from "@/db/schema";
import { audit } from "./audit";
import { normalizeTracking, poKey } from "./courier-match";
import { convertToIls } from "./fx";
import { representativeRateOn } from "./fx-fetch";
import { applyLineFields } from "./line-fields";
import { parseNumeric } from "./numeric";
import { isFullySupplied } from "./supplied-qty";
import {
  decideLinePrice,
  decideSuppliedQty,
  documentIssue,
  gapLabel,
  itemMatchesLine,
  PRICE_CHANGE_ALERT,
  PRICE_UPDATE_FROM,
  priceDocLabel,
  priceGap,
  priceOwner,
  PRICE_DOC_TYPES,
  round,
  type LineDecision,
  type PriceDoc,
  type PriceDocCharge,
  type PriceDocItem,
  type PriceDocType,
  type SuppliedDecision,
} from "./purchase-price";
import type { PurchaseDocumentInput } from "./validation";

const ACTOR = "agent:purchase-price";

/** Rounding between a printed price and a typed one; wider when a rate is involved. */
const SAME_CURRENCY_GAP = 0.005;
const CONVERTED_GAP = 0.02;

interface PoLine {
  line: OrderLine;
  orderNumber: string;
  customer: string;
  receivedDate: string;
  inScope: boolean;
}

type StoredDoc = PriceDoc & { row: PurchaseDocument };

export interface PriceRefreshSummary {
  /** Lines written, with the fields that moved. */
  updated: { lineId: number; poNumber: string; pn: string | null; changed: string[] }[];
  /** Lines whose exchange rate is not available yet; the next run tries again. */
  waitingForRate: number[];
  /** New items on the "דורש טיפול" list. */
  alerts: { poNumber: string; reasons: string[] }[];
  /** Purchase orders that failed this time (logged; the rest went on). */
  failed: string[];
}

export interface PriceDocumentResult {
  docType: string;
  docNumber: string | null;
  status: "recorded" | "duplicate" | "skipped";
  reason?: string;
}

async function loadLines(): Promise<Map<string, PoLine[]>> {
  const rows = await db
    .select({
      line: orderLines,
      orderNumber: orders.orderNumber,
      customer: customers.name,
      receivedDate: sql<string>`${receivedDateSql}::text`,
    })
    .from(orderLines)
    .innerJoin(orders, eq(orderLines.orderId, orders.id))
    .innerJoin(customers, eq(orders.customerId, customers.id))
    .where(sql`coalesce(trim(${orderLines.poNumber}), '') <> ''`)
    .orderBy(orderLines.id);
  const byPo = new Map<string, PoLine[]>();
  for (const row of rows) {
    const key = poKey(row.line.poNumber);
    if (!key) continue;
    const entry = { ...row, inScope: row.receivedDate >= PRICE_UPDATE_FROM };
    const list = byPo.get(key);
    if (list) list.push(entry);
    else byPo.set(key, [entry]);
  }
  return byPo;
}

async function loadDocuments(): Promise<Map<string, StoredDoc[]>> {
  const rows = await db.select().from(purchaseDocuments).orderBy(purchaseDocuments.id);
  const byPo = new Map<string, StoredDoc[]>();
  for (const row of rows) {
    const doc: StoredDoc = {
      id: row.id,
      docType: row.docType,
      docNumber: row.docNumber,
      docDate: row.docDate,
      currency: row.currency,
      items: row.items as PriceDocItem[],
      charges: row.charges as PriceDocCharge[],
      totalBeforeVat: parseNumeric(row.totalBeforeVat),
      row,
    };
    for (const key of new Set(doc.items.map((item) => poKey(item.poNumber)))) {
      const list = byPo.get(key);
      if (list) list.push(doc);
      else byPo.set(key, [doc]);
    }
  }
  return byPo;
}

/**
 * The purchase orders the nightly task should look for documents about: every one
 * on an order received since the feature started, open or closed, delivered or not.
 * Those still owed goods come first: the price is settled by the first document, but
 * every further invoice moves the supplied quantity.
 */
export async function getPriceWorklist() {
  const [linesByPo, docsByPo] = await Promise.all([loadLines(), loadDocuments()]);
  const entries = [];
  for (const [key, all] of linesByPo) {
    const lines = all.filter((l) => l.inScope);
    if (lines.length === 0) continue;
    const docs = docsByPo.get(key) ?? [];
    entries.push({
      poNumber: lines[0].line.poNumber!,
      supplier: lines.find((l) => l.line.supplier)?.line.supplier ?? null,
      orderDate: lines.map((l) => l.receivedDate).sort()[0],
      allLinesInvoiced: lines.every((l) => l.line.priceDocType === "invoice"),
      awaitingInvoice: lines.some(
        ({ line }) => line.isOpen && line.manualStatus !== "הגיע" && !isFullySupplied(line),
      ),
      lines: lines.map(({ line, orderNumber, customer }) => ({
        lineId: line.id,
        orderNumber,
        customer,
        pn: line.pn,
        sku: line.sku,
        qty: line.qty,
        qtySupplied: line.qtySupplied,
        price: priceOwner(line),
        pricedFrom: line.priceDocType,
      })),
      recordedDocuments: docs.map((d) => ({
        docType: d.docType,
        docNumber: d.docNumber,
        docDate: d.docDate,
        emailId: d.row.emailId,
      })),
    });
  }
  return entries.sort(
    (a, b) =>
      Number(b.awaitingInvoice) - Number(a.awaitingInvoice) ||
      Number(a.allLinesInvoiced) - Number(b.allLinesInvoiced) ||
      b.orderDate.localeCompare(a.orderDate) ||
      a.poNumber.localeCompare(b.poNumber),
  );
}

/** Stores the documents that are new, then refreshes the purchase orders they name. */
export async function recordPurchaseDocuments(
  inputs: PurchaseDocumentInput[],
): Promise<{ ok: true; documents: PriceDocumentResult[] } & PriceRefreshSummary> {
  const linesByPo = await loadLines();
  const documents: PriceDocumentResult[] = [];
  const touched = new Set<string>();

  for (const input of inputs) {
    const base = { docType: input.docType, docNumber: input.docNumber };
    const items: PriceDocItem[] = input.items.map((item) => ({
      ...item,
      poNumber: item.poNumber ?? input.poNumber,
    }));
    const keys = [...new Set(items.map((item) => poKey(item.poNumber)))].filter(Boolean).sort();
    const known = keys.filter((key) => linesByPo.has(key));
    const inScope = known.filter((key) => linesByPo.get(key)!.some((l) => l.inScope));
    if (inScope.length === 0) {
      documents.push({
        ...base,
        status: "skipped",
        reason:
          known.length === 0
            ? "unknown PO — no order line carries this purchase-order number"
            : `the order was received before ${PRICE_UPDATE_FROM}`,
      });
      continue;
    }
    for (const key of inScope) touched.add(key);

    const number = normalizeTracking(input.docNumber) || `mail:${input.emailId}`;
    const [row] = await db
      .insert(purchaseDocuments)
      .values({
        identity: [input.docType, number, input.docDate, keys.join(",")].join("|"),
        docType: input.docType,
        docNumber: input.docNumber,
        docDate: input.docDate,
        supplier: input.supplier,
        currency: input.currency,
        items,
        charges: input.charges,
        totalBeforeVat: input.totalBeforeVat === null ? null : String(input.totalBeforeVat),
        emailId: input.emailId,
        threadId: input.threadId,
        subject: input.subject,
        sender: input.from,
        receivedAt: input.receivedAt,
      })
      .onConflictDoNothing()
      .returning({ id: purchaseDocuments.id });
    documents.push({ ...base, status: row ? "recorded" : "duplicate" });
    if (row) {
      await audit(
        "purchase_document",
        row.id,
        "create",
        { docType: input.docType, docNumber: input.docNumber, purchaseOrders: keys, emailId: input.emailId },
        ACTOR,
      );
    }
  }

  const refreshed =
    touched.size > 0
      ? await refreshPurchasePrices([...touched])
      : { updated: [], waitingForRate: [], alerts: [], failed: [] };
  return { ok: true, documents, ...refreshed };
}

/**
 * Brings the lines of these purchase orders — or of every one with documents — in
 * line with the documents stored for them. Never throws: it also runs behind a
 * saved edit and after a response, where a failure must not undo anything.
 */
export async function refreshPurchasePrices(poNumbers?: string[]): Promise<PriceRefreshSummary> {
  const summary: PriceRefreshSummary = { updated: [], waitingForRate: [], alerts: [], failed: [] };
  let linesByPo: Map<string, PoLine[]>;
  let docsByPo: Map<string, StoredDoc[]>;
  let allocated: Set<number>;
  try {
    let allocations: { lineId: number }[];
    [linesByPo, docsByPo, allocations] = await Promise.all([
      loadLines(),
      loadDocuments(),
      db.selectDistinct({ lineId: courierInvoiceAllocations.lineId }).from(courierInvoiceAllocations),
    ]);
    allocated = new Set(allocations.map((a) => a.lineId));
  } catch (error) {
    console.error("refreshPurchasePrices: reading failed", error);
    return { ...summary, failed: poNumbers ?? ["all"] };
  }

  for (const key of poNumbers ? new Set(poNumbers.map(poKey)) : docsByPo.keys()) {
    const lines = linesByPo.get(key) ?? [];
    const docs = docsByPo.get(key) ?? [];
    if (docs.length === 0 || !lines.some((l) => l.inScope)) continue;
    try {
      await refreshPurchaseOrder(key, lines, docs, allocated, summary);
    } catch (error) {
      summary.failed.push(key);
      console.error(`refreshPurchasePrices: ${key} failed`, error);
    }
  }

  try {
    if (summary.updated.length > 0) {
      for (const path of ["/orders", "/monthly", "/bol"]) revalidatePath(path);
    }
    if (summary.updated.length > 0 || summary.alerts.length > 0) {
      revalidatePath("/");
      revalidatePath("/updates");
    }
  } catch (error) {
    console.error("refreshPurchasePrices: revalidate failed", error);
  }
  return summary;
}

async function refreshPurchaseOrder(
  key: string,
  lines: PoLine[],
  docs: StoredDoc[],
  allocated: Set<number>,
  summary: PriceRefreshSummary,
): Promise<void> {
  const all = lines.map((l) => l.line);
  const inScope = all.filter((_, i) => lines[i].inScope);
  // What a person should look at, by the document that raises it.
  const reasons = new Map<number, string[]>();
  const report = (docId: number, reason: string) =>
    reasons.set(docId, [...(reasons.get(docId) ?? []), reason]);

  const decisions = new Map<number, LineDecision>();
  for (const line of inScope) {
    const decision = decideLinePrice(line, docs, all);
    decisions.set(line.id, decision);
    const name = line.pn ?? line.sku ?? `שורה ${line.id}`;
    if (decision.kind === "unclear") report(decision.doc.id, `${name}: ${decision.reason}`);
    const supplied = await applySuppliedQty(line, decideSuppliedQty(line, docs, all));
    if (supplied.alert) report(supplied.alert.docId, `${name}: ${supplied.alert.text}`);
    if (supplied.written) {
      summary.updated.push({ lineId: line.id, poNumber: key, pn: line.pn, changed: ["qtySupplied"] });
    }
    if (decision.kind !== "price") continue;
    const outcome = await applyDecision(line, decision, allocated.has(line.id));
    if (outcome.waiting) summary.waitingForRate.push(line.id);
    if (outcome.changed.length > 0) {
      summary.updated.push({ lineId: line.id, poNumber: key, pn: line.pn, changed: outcome.changed });
    }
    for (const reason of outcome.alerts) report(decision.latest.id, `${name}: ${reason}`);
  }

  for (const doc of docs) {
    // Of interest only while some line still lacks a document at least this good.
    const rank = PRICE_DOC_TYPES.indexOf(doc.docType as PriceDocType);
    const stillNeeded = inScope.some((line) => {
      const decision = decisions.get(line.id)!;
      return decision.kind !== "price" || PRICE_DOC_TYPES.indexOf(decision.docType) > rank;
    });
    if (!stillNeeded && doc.docType !== "credit_note") continue;
    const issue = documentIssue(doc);
    if (issue) {
      report(doc.id, issue);
      continue;
    }
    // Items nobody ordered through us are normal; items nobody can place while one
    // of our lines is missing from the document are a part number to sort out.
    const lineMissing = inScope.some((line) => !doc.items.some((i) => itemMatchesLine(i, line)));
    if (!lineMissing) continue;
    for (const item of doc.items) {
      if (poKey(item.poNumber) !== key || all.some((line) => itemMatchesLine(item, line))) continue;
      report(doc.id, `מק"ט ${item.pn ?? item.sku ?? "חסר"} במסמך לא תואם לאף שורה בהזמנת הרכש`);
    }
  }

  for (const [docId, texts] of reasons) {
    const doc = docs.find((d) => d.id === docId)!;
    if (await raiseAlert(key, doc, texts)) summary.alerts.push({ poNumber: key, reasons: texts });
  }
}

/**
 * The supplied quantity the invoices add up to. A person's figure stands, and the
 * gap against the invoices is raised for them to settle.
 *
 * Runs before the price of the same line: it does not wait for an exchange rate. The
 * line in hand is brought up to date, since the price write checks nobody else
 * touched the row.
 */
async function applySuppliedQty(
  line: OrderLine,
  decision: SuppliedDecision,
): Promise<{ written: boolean; alert?: { docId: number; text: string } }> {
  if (decision.kind === "none") return { written: false };
  const manual = line.qtySuppliedSource === "manual";
  if (decision.kind === "unclear") {
    // Once a person has answered there is nothing left to ask.
    return manual
      ? { written: false }
      : { written: false, alert: { docId: decision.doc.id, text: decision.reason } };
  }
  const { qty, latest } = decision;
  if (parseNumeric(line.qtySupplied) === qty) return { written: false };
  if (manual) {
    const text = `כמות מסופקת ידנית ${line.qtySupplied}, לפי החשבוניות ${qty}. הערך הידני לא שונה.`;
    return { written: false, alert: { docId: latest.id, text } };
  }

  const [now] = await db.select().from(orderLines).where(eq(orderLines.id, line.id));
  if (!now || now.updatedAt?.getTime() !== line.updatedAt?.getTime()) return { written: false };
  const fields = { qtySupplied: String(qty), qtySuppliedSource: "document" };
  await applyLineFields(now, fields, { source: "supplier_invoice", document: latest.id, number: latest.docNumber }, ACTOR);
  const [after] = await db.select().from(orderLines).where(eq(orderLines.id, line.id));
  if (after) Object.assign(line, { ...fields, updatedAt: after.updatedAt });
  return { written: true };
}

/** The rate for a document's date, fetched once and then kept on the document. */
async function documentRate(doc: StoredDoc): Promise<{ rate: number; date: string } | null> {
  if (doc.currency === "ILS") return { rate: 1, date: doc.docDate };
  const { row } = doc;
  if (row.fxRate && row.fxRateDate) return { rate: Number(row.fxRate), date: row.fxRateDate };
  const found = await representativeRateOn(doc.docDate, doc.currency);
  if (!found) return null;
  await db
    .update(purchaseDocuments)
    .set({ fxRate: found.rate, fxRateDate: found.rateDate })
    .where(eq(purchaseDocuments.id, row.id));
  row.fxRate = found.rate;
  row.fxRateDate = found.rateDate;
  return { rate: Number(found.rate), date: found.rateDate };
}

const NUMERIC_FIELDS = new Set(["buyPrice", "buyPriceForeign", "fxRate", "shippingCost"]);

function moved(line: OrderLine, fields: Record<string, unknown>): string[] {
  return Object.keys(fields).filter((k) => {
    const before = line[k as keyof OrderLine];
    return NUMERIC_FIELDS.has(k)
      ? parseNumeric(before as string | null) !== parseNumeric(fields[k] as string | null)
      : (before ?? null) !== fields[k];
  });
}

async function applyDecision(
  line: OrderLine,
  decision: Extract<LineDecision, { kind: "price" }>,
  courierCharged: boolean,
): Promise<{ changed: string[]; alerts: string[]; waiting: boolean }> {
  const parts = decision.parts as (Omit<(typeof decision.parts)[number], "doc"> & { doc: StoredDoc })[];
  const { docType, latest } = decision;
  const alerts: string[] = [];
  const waiting = { changed: [], alerts: [], waiting: true };

  const rates: { rate: number; date: string }[] = [];
  for (const part of parts) {
    const rate = await documentRate(part.doc);
    if (!rate) return waiting;
    rates.push(rate);
  }
  const totalQty = parts.reduce((total, p) => total + (p.qty ?? 0), 0);
  const weights = parts.map((p) => (parts.length === 1 ? 1 : p.qty! / totalQty));
  const shekels = parts.reduce((total, p, i) => total + weights[i] * p.unitPrice * rates[i].rate, 0);
  const shipping = round(parts.reduce((total, p, i) => total + p.shipping * rates[i].rate, 0), 2);
  const currency = parts.every((p) => p.doc.currency === latest.currency) ? latest.currency : null;
  const foreign =
    currency && currency !== "ILS"
      ? parts.reduce((total, p, i) => total + weights[i] * p.unitPrice, 0)
      : null;

  const owner = priceOwner(line);
  // The purchase-order upload read the same document, reviewed by a person: its
  // figure stands, and only the date of the conversion comes from here.
  const keepAmount =
    owner === "manual" ||
    (owner === "document" && docType === "purchase_order" && line.poUnitCost !== null);

  const fields: Record<string, unknown> = { priceDocType: docType, priceDocDate: latest.docDate };
  const shekelsTyped = line.buyPrice !== null && !["boi", "document"].includes(line.fxRateSource ?? "");

  if (keepAmount) {
    const redate = line.priceDocDate !== latest.docDate || line.buyPrice === null;
    if (line.buyPriceForeign !== null && line.fxRateSource !== "document" && !shekelsTyped && redate) {
      const found = await representativeRateOn(latest.docDate, line.buyCurrency ?? "USD");
      if (!found) return waiting;
      Object.assign(fields, {
        buyPrice: String(convertToIls(Number(line.buyPriceForeign), Number(found.rate))),
        fxRate: found.rate,
        fxRateDate: found.rateDate,
        fxRateSource: "boi",
      });
    }
  } else {
    // Four decimals: a component at ₪0.0443 is not one at ₪0.04.
    const buyPrice = round(shekels, 4);
    const newestRate = rates.map((r) => r.date).sort().at(-1)!;
    Object.assign(fields, {
      buyPrice: String(buyPrice),
      buyPriceForeign: foreign === null ? null : String(round(foreign, 6)),
      buyCurrency: foreign === null ? null : currency,
      buyForeignSource: foreign === null ? null : "document",
      // One document: the published rate. Several: the rate their average works out to.
      fxRate:
        foreign === null
          ? null
          : String(parts.length === 1 ? rates[0].rate : round(shekels / foreign, 6)),
      fxRateDate: foreign === null ? null : newestRate,
      fxRateSource: foreign === null ? "document" : "boi",
    });
  }

  if (owner === "manual" && docType === "invoice") {
    const sameCurrency = !shekelsTyped && foreign !== null && (line.buyCurrency ?? "USD") === currency;
    const typed = sameCurrency
      ? Number(line.buyPriceForeign)
      : Number(fields.buyPrice ?? line.buyPrice);
    const invoiced = sameCurrency ? foreign : shekels;
    const exact = sameCurrency || (shekelsTyped && currency === "ILS");
    const gap = priceGap(typed, invoiced);
    if (Math.abs(gap) > (exact ? SAME_CURRENCY_GAP : CONVERTED_GAP)) {
      const unit = sameCurrency ? currency : "ILS";
      alerts.push(
        `מחיר ידני ${round(typed, 4)} ${unit}, בחשבונית ${round(invoiced, 4)} ${unit} (${gapLabel(gap)}). המחיר הידני לא שונה.`,
      );
    }
  }

  let jump: string | null = null;
  if (owner === "document" && !keepAmount) {
    const sameCurrency = foreign !== null && line.buyPriceForeign !== null && line.buyCurrency === currency;
    const before = parseNumeric(sameCurrency ? line.buyPriceForeign : line.buyPrice);
    const after = sameCurrency ? foreign : shekels;
    if (before !== null && Math.abs(priceGap(before, after)) > PRICE_CHANGE_ALERT + 1e-9) {
      const unit = sameCurrency ? currency : "ILS";
      jump = `המחיר עודכן מ-${round(before, 4)} ל-${round(after, 4)} ${unit} (${gapLabel(priceGap(before, after))}).`;
    }
  }

  if (shipping > 0) {
    if (line.shippingCost === null || line.shippingCostSource === "supplier") {
      Object.assign(fields, { shippingCost: String(shipping), shippingCostSource: "supplier" });
    } else if (courierCharged) {
      alerts.push(
        `הספק חייב משלוח ₪${shipping}, אבל כבר נרשמה עלות משלוח ₪${line.shippingCost} מחשבונית בלדר. ייתכן כפל; עלות המשלוח לא שונתה.`,
      );
    } else if (
      docType === "invoice" &&
      Math.abs(priceGap(Number(line.shippingCost), shipping)) > CONVERTED_GAP
    ) {
      alerts.push(
        `עלות משלוח ידנית ₪${line.shippingCost}, בחשבונית הספק ₪${shipping}. הערך הידני לא שונה.`,
      );
    }
  } else if (line.shippingCostSource === "supplier") {
    Object.assign(fields, { shippingCost: null, shippingCostSource: null });
  }

  const changed = moved(line, fields);
  if (changed.length === 0) return { changed, alerts, waiting: false };

  // Fetching a rate can take seconds. If the line was edited meanwhile, that edit is
  // newer than this decision; the next run decides again from the line as it is.
  const [now] = await db.select().from(orderLines).where(eq(orderLines.id, line.id));
  if (!now || now.updatedAt?.getTime() !== line.updatedAt?.getTime()) {
    return { changed: [], alerts: [], waiting: false };
  }
  await applyLineFields(
    now,
    fields,
    {
      source: "purchase_price",
      documents: parts.map((p, i) => ({
        type: p.doc.docType,
        number: p.doc.docNumber,
        date: p.doc.docDate,
        emailId: p.doc.row.emailId,
        currency: p.doc.currency,
        qty: p.qty,
        printedPrice: p.basePrice,
        priceWithCharges: round(p.unitPrice, 6),
        shipping: round(p.shipping, 2),
        rate: rates[i].rate,
        rateDate: rates[i].date,
      })),
    },
    ACTOR,
  );
  if (jump) alerts.push(jump);
  return { changed, alerts, waiting: false };
}

/**
 * One item on the "דורש טיפול" list. The unique (message, PO, kind) key is what
 * keeps a document from raising the same thing every night; it is keyed by the
 * document, not the mail, because one mail can carry two documents.
 */
async function raiseAlert(poNumber: string, doc: StoredDoc, texts: string[]): Promise<boolean> {
  const { row } = doc;
  const title = `${priceDocLabel(doc.docType)}${doc.docNumber ? ` ${doc.docNumber}` : ""}`;
  const [created] = await db
    .insert(mailUpdates)
    .values({
      messageId: `price:${row.id}`,
      threadId: row.threadId ?? row.emailId,
      poNumber,
      kind: "buy_price",
      subject: row.subject ? `${title} · ${row.subject}` : title,
      sender: row.sender,
      receivedAt: row.receivedAt ?? doc.docDate,
      quote: texts.join("\n"),
      source: "agent",
    })
    .onConflictDoNothing()
    .returning({ id: mailUpdates.id });
  if (!created) return false;
  await audit("mail_update", created.id, "create", { poNumber, kind: "buy_price", document: row.id }, ACTOR);
  return true;
}
