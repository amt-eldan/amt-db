/**
 * Which line a bill-of-lading number belongs to, and whether it may be written
 * there — the rules behind POST /api/bol/matches, where the shipment-tracking
 * agent posts the tracking numbers it found in the mailbox.
 *
 * Two steps, both unattended, both irreversible from the agent's side: find the
 * line (resolveBolLine, when the email quotes a P/N instead of our lineId) and
 * decide whether to write on it (evaluateBolMatch). Kept pure — and separate
 * from the code that touches the database — so the rules are unit-testable on
 * their own.
 */

import { normalizeTracking, poKey } from "./courier-match";

/** The part of a line these rules look at. */
export interface BolTarget {
  bol: string | null;
  isOpen: boolean;
  /** Numbers of earlier shipments on the line. */
  earlierBols?: string[];
  /** Numbers a person took off the line. */
  dismissedBols?: string[];
  /** Supplied in part: the rest is waiting for a number (awaitsNextBol). */
  awaitsNext?: boolean;
  /** A further number may be added after the one it holds (mayAddBol). */
  mayAdd?: boolean;
  /** The supplier's invoices already cover the whole ordered quantity. */
  invoicedInFull?: boolean;
}

/** A line the tracking number can be attached to, with every key it may be found by. */
export interface BolCandidateLine extends BolTarget {
  lineId: number;
  orderNumber: string;
  pn: string | null;
  sku: string | null;
  poNumber: string | null;
  supplier: string | null;
  /** 'הגיע' marks a line a person closed out by hand — it needs no tracking. */
  manualStatus?: string | null;
}

/** The keys quoted in the email, used when the caller has no lineId to give. */
export interface BolSearchKeys {
  pn?: string | null;
  poNumber?: string | null;
  orderNumber?: string | null;
  supplier?: string | null;
}

/** Which key carried the match, for the response and the audit trail. */
export type BolMatchedBy = "lineId" | "poNumber" | "pn" | "orderNumber";

export type BolResolution =
  | { lineId: number; matchedBy: BolMatchedBy }
  | { lineId: null; reason: string };

/** A proposed match, after Zod validation (confidence is a 0..1 string). */
export interface BolProposal {
  bol: string;
  confidence: string | null;
}

/**
 * Minimum confidence that may be written automatically. An ambiguous match is
 * skipped and reported back for the daily summary instead of landing silently;
 * Eldan then fills it by hand. A match that omits confidence is trusted (the
 * agent asserts it).
 */
export const MIN_AUTO_CONFIDENCE = 0.5;

export type BolMatchVerdict = { write: true } | { write: false; reason: string };

/** True when a line has no usable bill of lading yet (NULL or whitespace). */
export function isBolEmpty(line: Pick<BolTarget, "bol">): boolean {
  return !line.bol || line.bol.trim() === "";
}

/** Decides whether a proposed bill of lading may be written to a line. */
export function evaluateBolMatch(
  existing: BolTarget | undefined,
  match: BolProposal,
): BolMatchVerdict {
  if (!existing) return { write: false, reason: "line not found" };
  if (!existing.isOpen) return { write: false, reason: "line is closed" };

  const wanted = key(match.bol);
  if (existing.earlierBols?.some((b) => key(b) === wanted)) {
    return { write: false, reason: "bol already on the line (an earlier shipment)" };
  }

  // A person's removal outranks the mail the number came from.
  if (existing.dismissedBols?.some((b) => key(b) === wanted)) {
    return { write: false, reason: "bol was removed from this line by a person" };
  }

  // Never overwrite. Where the line may still get goods the new number is *added* after
  // the one it holds, which is kept (lib/shipments). Otherwise the same value means an earlier run already handled it; a
  // different value is a real conflict for a human, so report which it was.
  if (!isBolEmpty(existing) && !(existing.mayAdd && key(existing.bol) !== wanted)) {
    return {
      write: false,
      reason:
        existing.bol!.trim() === match.bol
          ? "bol already set (same value)"
          : "bol already set to a different value — needs manual review",
    };
  }

  if (match.confidence !== null && Number(match.confidence) < MIN_AUTO_CONFIDENCE) {
    return {
      write: false,
      reason: `confidence ${match.confidence} below ${MIN_AUTO_CONFIDENCE} — needs manual review`,
    };
  }

  return { write: true };
}

/**
 * Identifiers survive being retyped — the same normalization the courier matcher
 * uses on tracking numbers, so "CH-USB-2" in an email and "ch usb 2" on the line
 * are one part number, and identifier comparison follows a single rule app-wide.
 */
function key(value: string | null | undefined): string {
  return normalizeTracking(value);
}

/** The keys, in the order of how strongly they identify a line. */
const SEARCH_KEYS = [
  { field: "poNumber", matchedBy: "poNumber" as BolMatchedBy },
  { field: "pn", matchedBy: "pn" as BolMatchedBy },
  { field: "orderNumber", matchedBy: "orderNumber" as BolMatchedBy },
] as const;

/** A line matches the P/N from the email by its own pn or by its catalog number. */
function matchesPn(line: BolCandidateLine, wanted: string): boolean {
  return key(line.pn) === wanted || key(line.sku) === wanted;
}

function matchesKey(line: BolCandidateLine, field: string, wanted: string): boolean {
  if (field === "pn") return matchesPn(line, wanted);
  if (field === "poNumber") return poKey(line.poNumber) === wanted;
  return key(line.orderNumber) === wanted;
}

/** A line a new number could go to: it has none, or the rest of its goods needs one. */
function isWaiting(line: BolCandidateLine): boolean {
  return isBolEmpty(line) || line.awaitsNext === true;
}

/** Line numbers in a skip reason, so a human knows where to look. */
function ids(lines: BolCandidateLine[]): string {
  return lines.map((line) => line.lineId).join(", ");
}

/**
 * Finds the one line a tracking number belongs to when the caller has no lineId
 * — the email arrived on its own, quoting a P/N (or a PO / order number) rather
 * than our internal id.
 *
 * Every key that was supplied must match: keys narrow, they do not compete, so
 * "P/N X on order Y" is stricter than "P/N X" and never looser. `supplier` is
 * confirmation only (the sender's spelling rarely equals ours) and is used just
 * to break a tie.
 *
 * The result is a single line or nothing. A P/N repeats across orders, so an
 * ambiguous set is **not** resolved by picking one: it is reported, and Eldan
 * fills that number by hand. This is the same no-guessing rule the courier
 * matcher follows, and it matters more here — a wrong BOL puts one supplier's
 * shipment on another customer's line.
 *
 * Lines that already carry a bill of lading are set aside first, so a second
 * item for the same P/N goes to the line still waiting for a number instead of
 * colliding with the one already filled. When the only matching line is already
 * taken it is still returned, so evaluateBolMatch can state whether this is a
 * repeat of the same number or a real conflict.
 */
export function resolveBolLine(
  keys: BolSearchKeys,
  candidates: BolCandidateLine[],
): BolResolution {
  const supplied = SEARCH_KEYS.map((k) => ({
    ...k,
    value: k.field === "poNumber" ? poKey(keys[k.field]) : key(keys[k.field]),
  })).filter((k) => k.value !== "");
  if (supplied.length === 0) {
    return { lineId: null, reason: "no lineId and no search keys (pn / poNumber / orderNumber)" };
  }

  const described = supplied.map((k) => `${k.field}=${keys[k.field]}`).join(" + ");
  const matched = candidates.filter((line) =>
    supplied.every((k) => matchesKey(line, k.field, k.value)),
  );
  if (matched.length === 0) {
    return { lineId: null, reason: `no line matches ${described}` };
  }

  const matchedBy = supplied[0].matchedBy;
  const open = matched.filter((line) => line.isOpen);
  if (open.length === 0) {
    return { lineId: null, reason: `only closed lines match ${described}` };
  }

  const waiting = open.filter(isWaiting);
  if (waiting.length === 0) {
    // Nothing left to fill. A single line is handed back anyway, so
    // evaluateBolMatch can say whether this is a repeat of the same number or a
    // real conflict; with several there is no one line to speak for.
    if (open.length === 1) return { lineId: open[0].lineId, matchedBy };
    return {
      lineId: null,
      reason: `all ${open.length} open lines matching ${described} already have a bill of lading (lines ${ids(open)})`,
    };
  }
  if (waiting.length === 1) return { lineId: waiting[0].lineId, matchedBy };

  const wantedSupplier = key(keys.supplier);
  const bySupplier = wantedSupplier
    ? waiting.filter((line) => key(line.supplier) === wantedSupplier)
    : [];
  if (bySupplier.length === 1) return { lineId: bySupplier[0].lineId, matchedBy };

  return {
    lineId: null,
    reason: `${waiting.length} open lines match ${described} (lines ${ids(waiting)}) — needs manual review`,
  };
}

export type BolLinesResolution =
  | { lineIds: number[]; matchedBy: BolMatchedBy }
  | { lineIds: null; reason: string };

/**
 * Every line a tracking number belongs to — usually one, and several when the
 * email names a whole purchase order.
 *
 * A purchase order is one shipment from one supplier: our PO lists the items, the
 * supplier ships them under one waybill, and the confirmation says "PO 4500012345
 * shipped, AWB 9860064911". So when the only identifying key is the PO number
 * (no P/N to narrow it to one item), the number belongs on **every** open line of
 * that PO still waiting for one. Refusing that as "ambiguous" was the bug: a PO
 * with three lines matched three lines, `resolveBolLine` reported it for manual
 * review, and a tracking number found by its purchase order never reached the
 * open orders at all.
 *
 * Three limits keep the fan-out from claiming lines the shipment did not carry:
 *  - **A P/N narrows to one item**, and stays one-line-or-nothing (that is
 *    `resolveBolLine`, unchanged) — a P/N repeats across unrelated orders.
 *  - **A waybill already on part of the PO is a partial shipment.** If any open
 *    line of the PO already carries this very number — typically written per item
 *    a moment earlier — the PO-wide report adds nothing: those lines are returned
 *    so the writer reports "already set", and the rest stay waiting for their own
 *    waybill instead of being given this one.
 *  - **Lines marked 'הגיע' by hand are left out**, as on every worklist: they
 *    arrived some other way and need no tracking number (and must not pick up this
 *    shipment's courier charge).
 */
export function resolveBolLines(
  keys: BolSearchKeys & { bol?: string | null },
  candidates: BolCandidateLine[],
): BolLinesResolution {
  const po = poKey(keys.poNumber);
  const narrowsToItem = key(keys.pn) !== "";
  if (!po || narrowsToItem) {
    const single = resolveBolLine(keys, candidates);
    return single.lineId === null
      ? { lineIds: null, reason: single.reason }
      : { lineIds: [single.lineId], matchedBy: single.matchedBy };
  }

  const order = key(keys.orderNumber);
  const described = `poNumber=${keys.poNumber}${order ? ` + orderNumber=${keys.orderNumber}` : ""}`;
  const onPo = candidates.filter(
    (line) => poKey(line.poNumber) === po && (!order || key(line.orderNumber) === order),
  );
  if (onPo.length === 0) return { lineIds: null, reason: `no line matches ${described}` };

  // Looked for on every line of the PO — arrived and closed ones too: the item that
  // shipped under this waybill may well have arrived since, and that does not make
  // the rest of the order part of its shipment.
  const bol = key(keys.bol);
  const carrying = bol ? onPo.filter((line) =>
        [line.bol, ...(line.earlierBols ?? [])].some((b) => key(b) === bol),
      ) : [];
  if (carrying.length > 0) {
    return { lineIds: carrying.map((line) => line.lineId), matchedBy: "poNumber" };
  }

  const open = onPo.filter((line) => line.isOpen && line.manualStatus !== "הגיע");
  if (open.length === 0) {
    return { lineIds: null, reason: `no open line still waiting for tracking matches ${described}` };
  }

  const waiting = open.filter(isWaiting);
  if (waiting.length > 0) {
    return { lineIds: waiting.map((line) => line.lineId), matchedBy: "poNumber" };
  }
  // Every line has a number, so this is a further shipment. It goes to the lines that
  // may still receive goods — first those nobody knows the supplied quantity of, and
  // only then those the supplier already invoiced in full, whose last invoice may
  // simply have been read before this mail. What it did not carry a person can take off.
  const further = open.filter((line) => line.mayAdd);
  const unknown = further.filter((line) => !line.invoicedInFull);
  const targets = unknown.length > 0 ? unknown : further;
  if (targets.length > 0) {
    return { lineIds: targets.map((line) => line.lineId), matchedBy: "poNumber" };
  }
  // Nothing left to fill. As in resolveBolLine, a single line is handed back so
  // the write guard can say whether this is the same number again or a conflict.
  if (open.length === 1) return { lineIds: [open[0].lineId], matchedBy: "poNumber" };
  return {
    lineIds: null,
    reason: `all ${open.length} open lines on ${described} already have a bill of lading (lines ${ids(open)})`,
  };
}
