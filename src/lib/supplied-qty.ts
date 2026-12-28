import { parseNumeric } from "./numeric";

/** Whose figure `qty_supplied` is; the edit forms and the invoice run both ask. */
export function suppliedQtyFields(
  line: { qtySupplied: string | null },
  next: string | null,
): { qtySupplied: string | null; qtySuppliedSource?: "manual" | null } {
  // Saving a form for another reason does not claim a figure the invoices set.
  // Clearing it hands it back to them.
  if (parseNumeric(next) === parseNumeric(line.qtySupplied)) return { qtySupplied: next };
  return { qtySupplied: next, qtySuppliedSource: next === null ? null : "manual" };
}

export interface SuppliedInput {
  qty: string | number | null;
  qtySupplied: string | number | null;
}

/**
 * What the supplier still owes on a line, or null when it cannot be said: nobody
 * recorded a supplied quantity, or the ordered one is missing. Never negative —
 * a supplier who sent extra owes nothing.
 */
export function missingQty(line: SuppliedInput): number | null {
  const ordered = parseNumeric(line.qty);
  const supplied = parseNumeric(line.qtySupplied);
  if (ordered === null || ordered <= 0 || supplied === null) return null;
  // Rounded so 0.3 - 0.1 does not print as 0.19999999999999998.
  return Math.max(0, Number((ordered - supplied).toFixed(6)));
}

/** Some of it came and some did not. Zero supplied is "nothing yet", not partial. */
export function isPartlySupplied(line: SuppliedInput): boolean {
  return (missingQty(line) ?? 0) > 0 && (parseNumeric(line.qtySupplied) ?? 0) > 0;
}

export function isFullySupplied(line: SuppliedInput): boolean {
  return missingQty(line) === 0;
}
