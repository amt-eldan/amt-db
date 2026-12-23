/**
 * Bringing invoices approved under an earlier rule to the current one: cost without
 * VAT, a shared waybill split by the value of the goods.
 *
 * Pure, so the report a person confirms and the writing that follows come from one
 * function and cannot disagree. What it cannot explain it does not touch: a line
 * whose shipping cost is not the sum of its allocations was typed by hand, and an
 * invoice whose stored shipments no longer describe its allocations has been
 * changed by some other route. Those are reported instead.
 */
import {
  allocationsFromShipments,
  resplitByValue,
  type CourierAllocationDraft,
  type CourierLineOption,
  type CourierShipment,
} from "./courier-match";

export interface RecomputeInvoice {
  id: number;
  courier: string;
  invoiceNumber: string;
  currency: string;
  shipments: CourierShipment[];
}

export interface RecomputeChange {
  invoiceId: number;
  courier: string;
  invoiceNumber: string;
  before: number;
  after: number;
  lineCount: number;
  shipments: CourierShipment[];
  allocations: CourierAllocationDraft[];
}

export type SkipReason = "currency" | "no-breakdown" | "manual-cost" | "lines-differ";

export interface RecomputePlan {
  changes: RecomputeChange[];
  skipped: { invoiceId: number; courier: string; invoiceNumber: string; reason: SkipReason }[];
  before: number;
  after: number;
}

const cents = (v: string | number | null | undefined) => Math.round(Number(v ?? 0) * 100);

export function planRecompute(
  invoices: RecomputeInvoice[],
  allocations: { invoiceId: number; lineId: number; amount: string }[],
  lines: CourierLineOption[],
): RecomputePlan {
  const costOf = new Map(lines.map((l) => [l.lineId, l.shippingCost]));
  const sums = new Map<number, number>();
  for (const a of allocations) sums.set(a.lineId, (sums.get(a.lineId) ?? 0) + cents(a.amount));
  const typedByHand = (lineId: number) => cents(costOf.get(lineId)) !== sums.get(lineId);

  const plan: RecomputePlan = { changes: [], skipped: [], before: 0, after: 0 };
  let before = 0;
  let after = 0;
  for (const invoice of invoices) {
    const current = allocations.filter((a) => a.invoiceId === invoice.id);
    if (current.length === 0) continue;
    const { id: invoiceId, courier, invoiceNumber } = invoice;
    const skip = (reason: SkipReason) =>
      plan.skipped.push({ invoiceId, courier, invoiceNumber, reason });

    if (invoice.currency !== "ILS") {
      skip("currency");
      continue;
    }
    if (invoice.shipments.length === 0) {
      skip("no-breakdown");
      continue;
    }
    const shipments = resplitByValue(invoice.shipments, lines);
    // A line deleted since approval took its allocation with it but is still named
    // in the stored list.
    const next = allocationsFromShipments(shipments).filter((a) => costOf.has(a.lineId));
    const was = new Map(current.map((a) => [a.lineId, cents(a.amount)]));
    const now = new Map(next.map((a) => [a.lineId, cents(a.amount)]));
    if (was.size !== now.size || [...was.keys()].some((lineId) => !now.has(lineId))) {
      skip("lines-differ");
      continue;
    }
    if ([...was].every(([lineId, c]) => now.get(lineId) === c)) continue;
    if (current.some((a) => typedByHand(a.lineId))) {
      skip("manual-cost");
      continue;
    }

    const old = [...was.values()].reduce((a, b) => a + b, 0);
    const fresh = [...now.values()].reduce((a, b) => a + b, 0);
    before += old;
    after += fresh;
    plan.changes.push({
      invoiceId,
      courier,
      invoiceNumber,
      before: old / 100,
      after: fresh / 100,
      lineCount: now.size,
      shipments,
      allocations: next,
    });
  }
  plan.before = before / 100;
  plan.after = after / 100;
  return plan;
}
