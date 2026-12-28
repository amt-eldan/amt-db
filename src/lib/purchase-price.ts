/**
 * What a line cost us, decided from the supplier documents read for its purchase
 * order.
 *
 * Pure: which document governs, how its charges are split, and whether what it says
 * is clear enough to act on. Fetching rates and writing is ./purchase-price-write.
 *
 * The rules, as agreed with the office:
 *  - invoice, then pro-forma, then order confirmation, then our purchase order;
 *    within a type the latest document date wins; several invoices are averaged by
 *    quantity;
 *  - shipping charged on the document is a shipping cost, not part of the unit
 *    price; every other charge is, split between the items by value;
 *  - what a person typed is never replaced;
 *  - anything unclear changes nothing and is reported.
 */

import { isPurchaseCurrency } from "./currency";
import { normalizeTracking, poKey } from "./courier-match";
import { parseNumeric } from "./numeric";

export const PRICE_DOC_TYPES = [
  "invoice",
  "proforma",
  "order_confirmation",
  "purchase_order",
  "credit_note",
] as const;
export type PriceDocType = (typeof PRICE_DOC_TYPES)[number];

export const PRICE_DOC_LABELS: Record<PriceDocType, string> = {
  invoice: "חשבונית ספק",
  proforma: "Proforma",
  order_confirmation: "אישור הזמנה",
  purchase_order: "הזמנת רכש",
  credit_note: "חשבונית זיכוי",
};

export function priceDocLabel(type: string | null | undefined): string {
  return PRICE_DOC_LABELS[type as PriceDocType] ?? "מסמך";
}

/** Orders received from the customer before this day keep the prices they have. */
export const PRICE_UPDATE_FROM = "2026-12-01";

/** An automatic price moving by more than this is shown to a person. */
export const PRICE_CHANGE_ALERT = 0.1;

export interface PriceDocItem {
  poNumber: string;
  pn: string | null;
  sku: string | null;
  qty: number | null;
  unitPrice: number | null;
  lineTotal: number | null;
}

export interface PriceDocCharge {
  kind: "shipping" | "other";
  label: string | null;
  amount: number;
}

export interface PriceDoc {
  id: number;
  docType: string;
  docNumber: string | null;
  docDate: string;
  currency: string;
  items: PriceDocItem[];
  charges: PriceDocCharge[];
  totalBeforeVat: number | null;
}

/** The columns of an order line the decision needs. */
export interface PriceLine {
  id: number;
  poNumber: string | null;
  pn: string | null;
  sku: string | null;
  qty: string | null;
  poQty: string | null;
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

function chargeTotal(doc: PriceDoc, kind: PriceDocCharge["kind"]): number {
  return sum(doc.charges.filter((c) => c.kind === kind).map((c) => c.amount));
}

/** Within a cent, or within `share` of the larger figure — rounding, not a mistake. */
function close(a: number, b: number, share: number): boolean {
  return Math.abs(a - b) <= Math.max(0.02, share * Math.max(Math.abs(a), Math.abs(b)));
}

/**
 * Why a document may not price anything, or null when it may.
 *
 * The arithmetic checks are what catches the expensive misreadings: a price per
 * hundred taken for a price per unit, a column read one off, a charge missed.
 */
export function documentIssue(doc: PriceDoc): string | null {
  if (doc.docType === "credit_note") return "התקבלה חשבונית זיכוי — המחיר לא עודכן";
  if (!isPurchaseCurrency(doc.currency)) return `מטבע לא ברור או בלי שער יציג (${doc.currency})`;
  const charged = doc.charges.some((c) => c.amount !== 0);
  for (const item of doc.items) {
    const name = item.pn ?? item.sku ?? "שורה בלי מק\"ט";
    if (item.unitPrice === null || item.unitPrice <= 0) return `מחיר ליחידה לא ברור (${name})`;
    if (item.qty !== null && item.qty <= 0) return `כמות לא ברורה (${name})`;
    if (item.qty === null && charged) return `כמות לא ברורה (${name}) — אי אפשר לחלק את העלויות`;
    if (
      item.qty !== null &&
      item.lineTotal !== null &&
      !close(item.qty * item.unitPrice, item.lineTotal, 0.01)
    ) {
      return `כמות × מחיר לא שווה לסכום השורה (${name}: ${item.qty} × ${item.unitPrice} מול ${item.lineTotal})`;
    }
  }
  if (doc.totalBeforeVat !== null && doc.items.every((i) => i.qty !== null)) {
    const total =
      sum(doc.items.map((i) => i.qty! * i.unitPrice!)) + sum(doc.charges.map((c) => c.amount));
    if (!close(total, doc.totalBeforeVat, 0.01)) {
      return `סכום השורות והעלויות (${round(total, 2)}) לא שווה לסה"כ לפני מע"מ (${doc.totalBeforeVat})`;
    }
  }
  return null;
}

/** True when a document item is this order line: same purchase order, same part number. */
export function itemMatchesLine(
  item: Pick<PriceDocItem, "poNumber" | "pn" | "sku">,
  line: Pick<PriceLine, "poNumber" | "pn" | "sku">,
): boolean {
  if (!poKey(item.poNumber) || poKey(item.poNumber) !== poKey(line.poNumber)) return false;
  const wanted = [item.pn, item.sku].map(normalizeTracking).filter(Boolean);
  const own = [line.pn, line.sku].map(normalizeTracking).filter(Boolean);
  return wanted.some((w) => own.includes(w));
}

/** What one document says about one line, in the document's currency. */
export interface PricePart {
  doc: PriceDoc;
  qty: number | null;
  /** As printed. */
  basePrice: number;
  /** With the line's share of the non-shipping charges. */
  unitPrice: number;
  /** The line's share of the shipping, in total rather than per unit. */
  shipping: number;
}

export type LineDecision =
  | { kind: "none" }
  | { kind: "price"; docType: PriceDocType; parts: PricePart[]; latest: PriceDoc }
  | { kind: "unclear"; reason: string; doc: PriceDoc };

/** The lines that share this one's purchase order and part number, itself included. */
function sharing(line: PriceLine, all: PriceLine[]): PriceLine[] {
  return all.filter((other) => itemMatchesLine({ ...line, poNumber: line.poNumber ?? "" }, other));
}

/**
 * How much of an item's shipping belongs to this line. Two customers' orders bought
 * on one purchase order split it by quantity, and what was bought beyond them keeps
 * its own share. A partial invoice belongs to the lines whole.
 */
function shippingShare(line: PriceLine, siblings: PriceLine[], itemQty: number | null): number {
  const quantities = siblings.map((s) => parseNumeric(s.qty));
  const own = parseNumeric(line.qty);
  if (own === null || quantities.some((q) => q === null)) return 1 / siblings.length;
  const denominator = Math.max(sum(quantities as number[]), itemQty ?? 0);
  return denominator > 0 ? own / denominator : 1 / siblings.length;
}

function partFor(line: PriceLine, doc: PriceDoc, siblings: PriceLine[]): PricePart | null {
  const items = doc.items.filter((item) => itemMatchesLine(item, line));
  const prices = new Set(items.map((i) => i.unitPrice));
  const qtyKnown = items.every((i) => i.qty !== null);
  // The same part twice at two prices, with no quantities to weigh them by.
  if (!qtyKnown && prices.size > 1) return null;

  const qty = qtyKnown ? sum(items.map((i) => i.qty!)) : null;
  const basePrice =
    qty !== null ? sum(items.map((i) => i.qty! * i.unitPrice!)) / qty : items[0].unitPrice!;

  // By value, over every item on the document — not only the ones we track.
  const charged = doc.charges.some((c) => c.amount !== 0);
  const value = charged ? sum(doc.items.map((i) => i.qty! * i.unitPrice!)) : 0;
  const other = charged ? chargeTotal(doc, "other") / value : 0;
  const shipping = charged ? (chargeTotal(doc, "shipping") * basePrice * qty!) / value : 0;

  return {
    doc,
    qty,
    basePrice,
    unitPrice: basePrice * (1 + other),
    shipping: shipping * shippingShare(line, siblings, qty),
  };
}

const RANK: PriceDocType[] = ["invoice", "proforma", "order_confirmation", "purchase_order"];

const newestFirst = (a: PriceDoc, b: PriceDoc) =>
  b.docDate.localeCompare(a.docDate) || b.id - a.id;

/** A re-issued document replaces the earlier one with the same number. */
function latestIssues(docs: PriceDoc[]): PriceDoc[] {
  const seen = new Set<string>();
  return [...docs].sort(newestFirst).filter((doc) => {
    const number = normalizeTracking(doc.docNumber);
    if (!number) return true;
    if (seen.has(number)) return false;
    seen.add(number);
    return true;
  });
}

/**
 * What the documents say this line costs.
 *
 * `docs` are all documents known, `lines` every order line on the same purchase
 * order (in scope or not — they share quantities and shipping either way).
 */
export function decideLinePrice(line: PriceLine, docs: PriceDoc[], lines: PriceLine[]): LineDecision {
  const matching = docs.filter((doc) => doc.items.some((item) => itemMatchesLine(item, line)));

  for (const docType of RANK) {
    const issued = latestIssues(matching.filter((d) => d.docType === docType));
    const usable = issued.filter((d) => documentIssue(d) === null);
    if (usable.length === 0) continue;
    const latest = usable[0];
    // One unreadable invoice among several leaves the average unknown.
    if (docType === "invoice" && issued.length > usable.length) {
      return {
        kind: "unclear",
        doc: latest,
        reason: "יש לשורה חשבונית נוספת שלא נקראה בבירור — אי אפשר לחשב ממוצע",
      };
    }

    const siblings = sharing(line, lines);
    const parts: PricePart[] = [];
    for (const doc of docType === "invoice" ? usable : [latest]) {
      const part = partFor(line, doc, siblings);
      if (!part) {
        return { kind: "unclear", doc, reason: "אותו מק\"ט מופיע בשני מחירים בלי כמויות" };
      }
      parts.push(part);
    }

    if (parts.length > 1) {
      if (parts.some((p) => p.qty === null)) {
        return { kind: "unclear", doc: latest, reason: "כמה חשבוניות לשורה, ובאחת מהן חסרה כמות" };
      }
      const ordered = siblings.map((s) => parseNumeric(s.poQty) ?? parseNumeric(s.qty));
      const invoiced = sum(parts.map((p) => p.qty!));
      if (ordered.every((q) => q !== null) && invoiced > sum(ordered as number[])) {
        return {
          kind: "unclear",
          doc: latest,
          reason: `הכמות בכל החשבוניות (${invoiced}) גדולה מהכמות שהוזמנה (${sum(ordered as number[])}) — ייתכן שחשבונית אחת מחליפה אחרת`,
        };
      }
    }
    return { kind: "price", docType, parts, latest };
  }
  return { kind: "none" };
}

export type SuppliedDecision =
  | { kind: "none" }
  | { kind: "qty"; qty: number; latest: PriceDoc }
  | { kind: "unclear"; reason: string; doc: PriceDoc };

/**
 * How much of a line the supplier has sent, by the quantities on its invoices — an
 * invoice travels with the goods, while a pro-forma or a confirmation only promises
 * them. Never more than the line ordered: what we bought beyond it is not this line's.
 *
 * Judged apart from the price: an invoice whose price or currency could not be read
 * still says how many units it carried.
 */
export function decideSuppliedQty(
  line: PriceLine,
  docs: PriceDoc[],
  lines: PriceLine[],
): SuppliedDecision {
  const matching = docs.filter((doc) => doc.items.some((item) => itemMatchesLine(item, line)));
  const invoices = latestIssues(matching.filter((d) => d.docType === "invoice"));
  const ordered = parseNumeric(line.qty);
  if (invoices.length === 0 || ordered === null) return { kind: "none" };
  const latest = invoices[0];
  if (matching.some((d) => d.docType === "credit_note")) return { kind: "none" };

  let invoiced = 0;
  for (const doc of invoices) {
    for (const item of doc.items.filter((i) => itemMatchesLine(i, line))) {
      const { qty, unitPrice, lineTotal } = item;
      const misread =
        qty !== null &&
        unitPrice !== null &&
        lineTotal !== null &&
        !close(qty * unitPrice, lineTotal, 0.01);
      if (qty === null || qty <= 0 || misread) {
        return { kind: "unclear", doc, reason: "הכמות בחשבונית לא ברורה — הכמות המסופקת לא עודכנה" };
      }
      invoiced += qty;
    }
  }
  invoiced = round(invoiced, 6);

  const siblings = sharing(line, lines);
  const needed = siblings.map((s) => parseNumeric(s.qty));
  if (invoices.length > 1) {
    // Two invoices for more than was bought: one probably replaces the other.
    const bought = siblings.map((s) => parseNumeric(s.poQty) ?? parseNumeric(s.qty));
    if (bought.every((q) => q !== null) && invoiced > sum(bought as number[])) {
      return { kind: "none" };
    }
  }
  if (siblings.length > 1 && (needed.some((q) => q === null) || invoiced < sum(needed as number[]))) {
    return {
      kind: "unclear",
      doc: latest,
      reason: `סופקו ${invoiced} יח' לפי החשבוניות, והמק"ט מופיע בכמה שורות באותה הזמנת רכש. יש לעדכן ידנית כמות מסופקת בכל שורה.`,
    };
  }
  return { kind: "qty", qty: Math.min(invoiced, ordered), latest };
}

/** The ownership columns of an order line. */
export interface OwnedPrice {
  buyPrice: string | null;
  buyPriceForeign: string | null;
  buyCurrency: string | null;
  buyForeignSource: string | null;
  fxRateSource: string | null;
  poUnitCost: string | null;
  poCurrency: string | null;
}

/**
 * Whose price is on the line. A figure of unknown origin — from before origins were
 * recorded — counts as a person's: replacing it could not be undone by the next run.
 */
export function priceOwner(line: OwnedPrice): "none" | "manual" | "document" {
  const shekels = parseNumeric(line.buyPrice);
  const foreign = parseNumeric(line.buyPriceForeign);
  if (shekels === null && foreign === null) return "none";
  if (shekels !== null && line.fxRateSource !== "boi" && line.fxRateSource !== "document") {
    return "manual";
  }
  if (foreign === null) return "document";
  if (line.buyForeignSource) return line.buyForeignSource === "document" ? "document" : "manual";
  const fromUpload =
    foreign === parseNumeric(line.poUnitCost) && line.poCurrency === (line.buyCurrency ?? "USD");
  return fromUpload ? "document" : "manual";
}

/** Converted, but not by an invoice yet: the invoice's date will move the rate. */
export function isProvisionalPrice(line: {
  priceDocType: string | null;
  fxRateSource: string | null;
}): boolean {
  return line.fxRateSource === "boi" && line.priceDocType !== null && line.priceDocType !== "invoice";
}

export function round(value: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round((value + Number.EPSILON) * f) / f;
}

/** Signed change from `from` to `to`, as a share of `from`. */
export function priceGap(from: number, to: number): number {
  return from === 0 ? (to === 0 ? 0 : Infinity) : (to - from) / from;
}

export function gapLabel(gap: number): string {
  if (!Number.isFinite(gap)) return "—";
  const percent = round(gap * 100, 1);
  return `${percent > 0 ? "+" : ""}${percent}%`;
}
