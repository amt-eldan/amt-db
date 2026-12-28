/**
 * Writes shipment status updates onto lines that already hold a bill of lading,
 * and converts a foreign purchase price already on the line the moment a delivery
 * date makes a rate available. It never takes a price from the report itself.
 *
 * The twin of writeBolMatches, and separate from it on purpose. That function
 * answers "here is a tracking number for a line that had none", and its central
 * guarantee is that it never overwrites `bol`. This one answers "here is where
 * that shipment has got to", runs twice a day against the same line for as long
 * as the shipment takes, and is *supposed* to replace its previous answer. One
 * function doing both would have to give up the never-overwrite rule.
 *
 * Two rules worth not breaking:
 *
 *  - **It never touches `bol`.** A status report cannot invent, correct or clear a
 *    tracking number.
 *  - **It writes only what actually changed.** A twice-daily run over a shipment
 *    that spends three weeks in transit would otherwise leave forty identical rows
 *    in audit_log and make the real transitions impossible to find.
 *
 * The carrier's own wording goes to two different places, and the difference is
 * the whole point. `shipment_status_text` is **always replaced** — it is this
 * run's reading of the tracking page, and next run's reading supersedes it.
 * `delivery_update` is filled **only while it is empty**, because that field is
 * where a person writes a note and an unattended run must not talk over them.
 *
 * Both used to be the same column, and that quietly lost every reading after the
 * first: the fill-only-when-empty rule cannot tell a human's note from this
 * function's own write from last Tuesday, so it protected its own stale text. The
 * normalized enum kept moving while the prose froze, which is why a shipment could
 * read "נמסר" on screen next to three-week-old carrier wording.
 *
 * Callers own authentication. Revalidation happens here, once, and only when
 * something was actually written.
 */

import { inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { orderLines, type OrderLine } from "@/db/schema";
import { convertBuyPriceToIls } from "./fx-apply";
import { applyLineFields, asText } from "./line-fields";
import { normalizeCarrierStatus } from "./shipment-status";
import { lineBols, sameBol, type EarlierShipment } from "./shipments";
import type { ShipmentUpdateInput } from "./validation";

export interface ShipmentUpdateResult {
  lineId: number;
  status: "written" | "unchanged" | "skipped";
  /** Which fields actually moved — the useful half of a twice-daily run's report. */
  changed?: string[];
  reason?: string;
}

export interface ShipmentWriteSummary {
  ok: true;
  written: number;
  unchanged: number;
  skipped: number;
  results: ShipmentUpdateResult[];
}

export async function writeShipmentUpdates(
  updates: ShipmentUpdateInput[],
): Promise<ShipmentWriteSummary> {
  const results: ShipmentUpdateResult[] = [];

  // One lookup for the whole batch — a run covers tens of lines and Neon is over
  // the network.
  const ids = [...new Set(updates.map((u) => u.lineId))];
  const byId = new Map<number, OrderLine>();
  if (ids.length > 0) {
    const found = await db.select().from(orderLines).where(inArray(orderLines.id, ids));
    for (const line of found) byId.set(line.id, line);
  }

  for (const update of updates) {
    const line = byId.get(update.lineId);
    if (!line) {
      results.push({ lineId: update.lineId, status: "skipped", reason: "line not found" });
      continue;
    }
    if (!line.isOpen) {
      results.push({ lineId: update.lineId, status: "skipped", reason: "line is closed" });
      continue;
    }
    // A status report is about a shipment, and without a tracking number there is
    // no shipment to report on. This is what keeps the two doors apart: a number
    // arrives through bol_submit_matches, never through here.
    if (!line.bol || line.bol.trim() === "") {
      results.push({
        lineId: update.lineId,
        status: "skipped",
        reason: "line has no bol — use bol_submit_matches first",
      });
      continue;
    }

    // Which box the report is about. Once a line has had more than one, a report
    // that does not say cannot be placed: guessing could mark goods still in the air
    // as delivered.
    const earlier = line.earlierShipments ?? [];
    if (!update.bol && earlier.length > 0) {
      results.push({
        lineId: update.lineId,
        status: "skipped",
        reason: `line has several bills of lading (${lineBols(line).join(", ")}) — send \`bol\` to say which one this is about`,
      });
      continue;
    }
    const isCurrent = !update.bol || sameBol(update.bol, line.bol);
    const index = isCurrent ? -1 : earlier.findIndex((s) => sameBol(s.bol, update.bol));
    if (!isCurrent && index === -1) {
      results.push({
        lineId: update.lineId,
        status: "skipped",
        reason: `bol ${update.bol} is not on this line`,
      });
      continue;
    }

    const fields = isCurrent
      ? await buildShipmentFields(line, update)
      : await buildEarlierFields(line, earlier, index, update);
    const changed = changedKeys(line, fields);

    if (changed.length === 0) {
      results.push({ lineId: update.lineId, status: "unchanged" });
      continue;
    }

    await applyLineFields(
      line,
      isCurrent ? { ...fields, shipmentStatusAt: new Date() } : fields,
      {
        agent: "shipment-status",
        url: update.sourceUrl,
        emailId: update.sourceEmailId,
        quote: update.sourceQuote,
        carrierStatus: update.statusText,
      },
      "agent:shipment-status",
    );

    byId.set(line.id, { ...line, ...fields } as OrderLine);
    results.push({ lineId: update.lineId, status: "written", changed });
  }

  const written = results.filter((r) => r.status === "written").length;
  if (written > 0) {
    revalidatePath("/");
    revalidatePath("/orders");
    revalidatePath("/monthly");
    revalidatePath("/bol");
  }

  return {
    ok: true,
    written,
    unchanged: results.filter((r) => r.status === "unchanged").length,
    skipped: results.filter((r) => r.status === "skipped").length,
    results,
  };
}

/**
 * What the update means in database terms.
 *
 * `status` is preferred over `statusText` when both arrive: an explicit enum from
 * a carrier page beats guessing at prose. When only prose arrives,
 * normalizeCarrierStatus decides — and returning null there is a real answer, so
 * an unreadable status leaves the column alone rather than clearing it.
 */
async function buildShipmentFields(
  line: OrderLine,
  update: ShipmentUpdateInput,
): Promise<Record<string, unknown>> {
  const fields: Record<string, unknown> = {};

  const status = update.status ?? normalizeCarrierStatus(update.statusText);
  if (status) fields.shipmentStatus = status;
  if (update.carrier && !line.carrier) fields.carrier = update.carrier;
  if (update.etaDate) fields.shipmentEta = update.etaDate;

  // The carrier's latest wording, always. This is the field the screens show for
  // "what does the carrier actually say", and a reading that is not replaced is a
  // reading that is wrong.
  if (update.statusText) fields.shipmentStatusText = update.statusText;

  // And a human's note, only ever filled while it is still empty.
  if (update.statusText && (!line.deliveryUpdate || line.deliveryUpdate.trim() === "")) {
    fields.deliveryUpdate = update.statusText;
  }

  // No date is inferred from a "delivered" status: the run's own clock is not the
  // carrier's handover date, and it is this date that picks the exchange rate.
  // A delivery reported without one simply has no delivered_at until it gets one.
  if (update.deliveredAt) fields.deliveredAt = update.deliveredAt;

  Object.assign(
    fields,
    await convertBuyPriceToIls(
      line,
      line.buyPriceForeign,
      line.buyCurrency,
      update.deliveredAt ?? line.deliveredAt,
    ),
  );

  return fields;
}

/**
 * The same report, for a shipment that is no longer the line's latest: it lands on
 * that shipment's own record. The check time moves only when something else did.
 */
async function buildEarlierFields(
  line: OrderLine,
  earlier: EarlierShipment[],
  index: number,
  update: ShipmentUpdateInput,
): Promise<Record<string, unknown>> {
  const before = earlier[index];
  const after: EarlierShipment = {
    ...before,
    shipmentStatus:
      update.status ?? normalizeCarrierStatus(update.statusText) ?? before.shipmentStatus,
    shipmentStatusText: update.statusText ?? before.shipmentStatusText,
    shipmentEta: update.etaDate ?? before.shipmentEta,
    carrier: before.carrier ?? update.carrier,
    deliveredAt: update.deliveredAt ?? before.deliveredAt,
  };
  if (asText([after]) === asText([before])) return {};
  after.shipmentStatusAt = new Date().toISOString();

  const fields: Record<string, unknown> = {
    earlierShipments: earlier.map((s, i) => (i === index ? after : s)),
  };
  // The first delivery a line sees is what a foreign price waits for, whichever box
  // it was.
  if (update.deliveredAt && !line.deliveredAt) {
    fields.deliveredAt = update.deliveredAt;
    Object.assign(
      fields,
      await convertBuyPriceToIls(line, line.buyPriceForeign, line.buyCurrency, update.deliveredAt),
    );
  }
  return fields;
}

/** The fields whose value would actually move, compared the way applyLineFields does. */
function changedKeys(line: OrderLine, fields: Record<string, unknown>): string[] {
  return Object.keys(fields).filter((k) => {
    const before = line[k as keyof OrderLine];
    return asText(before) !== asText(fields[k]);
  });
}
