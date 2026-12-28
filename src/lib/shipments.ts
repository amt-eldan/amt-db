import { hasBol } from "./bol";
import { isPartlySupplied, missingQty } from "./supplied-qty";

/**
 * A line can ship in several boxes. `order_lines.bol` and the shipment_* columns
 * beside it always describe the **latest** one — that is what every screen, the
 * tracking worklists and the row colour already read. When another waybill is
 * added, the one it follows moves here with its tracking state, and keeps being
 * tracked until the carrier delivers it.
 */
export interface EarlierShipment {
  bol: string;
  carrier: string | null;
  bolSource: string | null;
  bolConfidence: string | null;
  shipmentStatus: string | null;
  shipmentStatusAt: string | null; // ISO timestamp
  shipmentStatusText: string | null;
  shipmentEta: string | null;
  deliveredAt: string | null;
}

interface CurrentShipment {
  bol: string | null;
  carrier: string | null;
  bolSource: string | null;
  bolConfidence: string | null;
  shipmentStatus: string | null;
  shipmentStatusAt: Date | string | null;
  shipmentStatusText: string | null;
  shipmentEta: string | null;
  deliveredAt: string | null;
  earlierShipments: EarlierShipment[] | null;
}

/** The one spelling waybill numbers are compared in: "1Z 999-AA1" is "1z999aa1". */
export function sameBol(a: string | null | undefined, b: string | null | undefined): boolean {
  const key = (v: string | null | undefined) => (v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return key(a) !== "" && key(a) === key(b);
}

/** Every waybill on the line, latest first. */
export function lineBols(line: {
  bol: string | null;
  earlierShipments?: EarlierShipment[] | null;
}): string[] {
  const earlier = (line.earlierShipments ?? []).map((s) => s.bol).reverse();
  return [line.bol?.trim() ?? "", ...earlier].filter((b) => b !== "");
}

/** What a new number starts with: nothing is known about where it is. */
export const UNTRACKED = {
  shipmentStatus: null,
  shipmentStatusAt: null,
  shipmentStatusText: null,
  shipmentEta: null,
} as const;

/**
 * The fields that put another waybill on a line. A line without one simply gets it.
 *
 * `delivered_at` stays as it is: it is the date a foreign price may have been
 * converted by, and the next delivery will move it.
 */
export function nextShipmentFields(
  line: CurrentShipment,
  next: { bol: string; carrier: string | null; bolSource: string; bolConfidence: string | null },
) {
  if (!hasBol(line)) return { ...next, ...UNTRACKED };
  const at = line.shipmentStatusAt;
  const previous: EarlierShipment = {
    bol: line.bol!.trim(),
    carrier: line.carrier,
    bolSource: line.bolSource,
    bolConfidence: line.bolConfidence,
    shipmentStatus: line.shipmentStatus,
    shipmentStatusAt: at ? new Date(at).toISOString() : null,
    shipmentStatusText: line.shipmentStatusText,
    shipmentEta: line.shipmentEta,
    deliveredAt: line.shipmentStatus === "delivered" ? line.deliveredAt : null,
  };
  return {
    ...next,
    ...UNTRACKED,
    earlierShipments: [...(line.earlierShipments ?? []), previous],
  };
}

/**
 * The fields that take a waybill off a line, or null when it is not there. Taking
 * off the latest one brings back the one before it, tracking state and all.
 */
export function removeShipmentFields(
  line: { bol: string | null; earlierShipments: EarlierShipment[] | null },
  bol: string,
): Record<string, unknown> | null {
  const earlier = line.earlierShipments ?? [];
  if (!sameBol(line.bol, bol)) {
    const rest = earlier.filter((s) => !sameBol(s.bol, bol));
    return rest.length === earlier.length ? null : { earlierShipments: rest };
  }
  const back = earlier.at(-1);
  if (!back) return { bol: null, carrier: null, bolSource: null, bolConfidence: null, ...UNTRACKED };
  return {
    bol: back.bol,
    carrier: back.carrier,
    bolSource: back.bolSource,
    bolConfidence: back.bolConfidence,
    shipmentStatus: back.shipmentStatus,
    shipmentStatusAt: back.shipmentStatusAt ? new Date(back.shipmentStatusAt) : null,
    shipmentStatusText: back.shipmentStatusText,
    shipmentEta: back.shipmentEta,
    earlierShipments: earlier.slice(0, -1),
  };
}

interface SupplyState {
  bol: string | null;
  qty: string | null;
  qtySupplied: string | null;
  manualStatus: string | null;
}

/**
 * Part of the quantity is known to have been supplied, so the rest needs a waybill of
 * its own: the line goes back to the mailbox search. getBolWorklist asks the same
 * question in SQL.
 */
export function awaitsNextBol(line: SupplyState): boolean {
  return hasBol(line) && line.manualStatus !== "הגיע" && isPartlySupplied(line);
}

/**
 * Whether an unattended run may add a further number to a line that has one. Wider
 * than awaitsNextBol: nobody goes looking for a second number while the supplied
 * quantity is unknown, but a mail that brings one for exactly this line is believed.
 * Once a person said everything was supplied there is nothing left to ship. Invoices
 * for all of it do not say that: the last one is often read before the mail with its
 * waybill.
 */
export function mayAddBol(line: SupplyState & { qtySuppliedSource: string | null }): boolean {
  const done = missingQty(line) === 0 && line.qtySuppliedSource !== "document";
  return hasBol(line) && line.manualStatus !== "הגיע" && !done;
}

/** The dismissed list after a person took `bol` off the line. */
export function dismissBol(line: { dismissedBols: string[] | null }, bol: string): string[] {
  return [...(line.dismissedBols ?? []).filter((b) => !sameBol(b, bol)), bol.trim()];
}
