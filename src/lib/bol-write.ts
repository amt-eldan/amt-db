import { inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { getBolCandidateLines } from "@/db/queries";
import { orderLines, type OrderLine } from "@/db/schema";
import { hasBol } from "./bol";
import { evaluateBolMatch, resolveBolLines, type BolMatchedBy } from "./bol-match";
import { allocatePendingCourierShipments } from "./courier-allocate";
import { convertBuyPriceToIls } from "./fx-apply";
import { applyLineFields } from "./line-fields";
import { normalizeCarrierStatus } from "./shipment-status";
import { mayAddBol, nextShipmentFields } from "./shipments";
import type { BolMatchInput } from "./validation";

export interface BolMatchResult {
  /** null when no single line could be identified from the keys in the email. */
  lineId: number | null;
  status: "written" | "skipped";
  matchedBy?: BolMatchedBy;
  reason?: string;
}

export interface BolWriteSummary {
  ok: true;
  written: number;
  skipped: number;
  results: BolMatchResult[];
}

/**
 * Writes bill-of-lading matches found by the shipment-tracking agent onto their
 * lines, and reports what it did and did not write.
 *
 * This is the *only* place a tracking number is written automatically. Both
 * doors in — POST /api/bol/matches and the `bol_submit_matches` MCP tool — call
 * it with matches already validated by `bolMatchInput`: two code paths writing
 * that field by two sets of rules is how an unattended run ends up overwriting a
 * number a human had corrected.
 *
 * Filling `bol` no longer marks a line as arrived — it colours the row "במשלוח",
 * and only a carrier-confirmed `shipment_status = 'delivered'` turns it green.
 * Where that delivery status comes from is the other write path,
 * `writeShipmentUpdates` in ./shipment-write.
 *
 * A match either names its `lineId` (taken from the worklist) or quotes what the
 * email said — `pn`, `poNumber`, `orderNumber` — and `resolveBolLines` finds the
 * open line itself, so a tracking number that shows up without a worklist behind
 * it still lands. A purchase-order number on its own lands on every open line of
 * that order still waiting for a number: one PO, one supplier shipment.
 *
 * The rules, all of them enforced here:
 *  - a P/N resolves to one line or none: several lines matching it is reported,
 *    never guessed. A PO number alone covers all its waiting lines.
 *  - `evaluateBolMatch` decides: known line, still open, `bol` empty (or goods
 *    may still be on their way — then the number is added after it), confidence
 *    at or above the floor. Anything else is skipped with a reason.
 *  - a human's note in `delivery_update` is never overwritten — the carrier's
 *    wording only fills that field while it is still empty, and always lands in
 *    `shipment_status_text` regardless, which is what the screens read.
 *  - every write goes through `applyLineFields`, so the before/after diff and
 *    the source email land in `audit_log`.
 *
 * Callers own authentication. Revalidation happens here, once, and only when
 * something was actually written.
 */
export async function writeBolMatches(matches: BolMatchInput[]): Promise<BolWriteSummary> {
  const results: BolMatchResult[] = [];

  // Only fetched when at least one match arrived without a lineId, so the common
  // worklist path costs exactly what it did before.
  const needsLookup = matches.some((m) => m.lineId === null);
  const candidates = needsLookup ? await getBolCandidateLines() : [];

  // Resolve every match to a line first, so the rows can be read in one query
  // below. A match whose keys name no single line is reported here and never
  // reaches the write loop.
  const targets: {
    match: BolMatchInput;
    lineId: number;
    matchedBy: BolMatchedBy;
  }[] = [];
  for (const match of matches) {
    if (match.lineId !== null) {
      targets.push({ match, lineId: match.lineId, matchedBy: "lineId" });
      continue;
    }
    // A PO number on its own names every open line of that purchase order — one
    // supplier shipment — so it can resolve to several; a P/N stays one or none.
    const resolution = resolveBolLines(match, candidates);
    if (resolution.lineIds === null) {
      results.push({ lineId: null, status: "skipped", reason: resolution.reason });
      continue;
    }
    for (const lineId of resolution.lineIds) {
      targets.push({
        match,
        lineId,
        matchedBy: resolution.matchedBy,
      });
    }
  }

  // One lookup for the whole batch rather than a round-trip per match — a nightly
  // run covers tens of lines, and Neon is over the network.
  const byId = new Map<number, OrderLine>();
  const ids = [...new Set(targets.map((t) => t.lineId))];
  if (ids.length > 0) {
    const found = await db.select().from(orderLines).where(inArray(orderLines.id, ids));
    for (const line of found) byId.set(line.id, line);
  }

  const writtenNow = new Map<number, (string | null)[]>();
  for (const { match, lineId, matchedBy } of targets) {
    const existing = byId.get(lineId);

    const verdict = evaluateBolMatch(
      existing && {
        bol: existing.bol,
        isOpen: existing.isOpen,
        earlierBols: (existing.earlierShipments ?? []).map((s) => s.bol),
        dismissedBols: existing.dismissedBols ?? [],
        // Two mails with two numbers are two shipments. Two numbers out of one mail are
        // a contradiction for a person to look at.
        mayAdd:
          mayAddBol(existing) &&
          (!writtenNow.has(lineId) ||
            (match.sourceEmailId !== null &&
              !writtenNow.get(lineId)!.includes(match.sourceEmailId) &&
              !writtenNow.get(lineId)!.includes(null))),
      },
      match,
    );
    if (!verdict.write) {
      results.push({ lineId, status: "skipped", matchedBy, reason: verdict.reason });
      continue;
    }

    const line = existing!; // evaluateBolMatch only returns write:true for a line it found
    const shipment = {
      bol: match.bol,
      carrier: match.carrier,
      bolSource: "auto",
      bolConfidence: match.confidence,
    };
    // Written only over an empty `bol` — or after the shipment that is there, which is
    // kept as an earlier one.
    const fields: Record<string, unknown> = hasBol(line)
      ? nextShipmentFields(line, shipment)
      : shipment;

    // The shipment is now trackable, so record where it stands. shipment_status is
    // the normalized value the /bol screen filters on; the carrier's own wording
    // goes to delivery_update — but only when that field is still empty, because a
    // human's note there must not be overwritten by an automated run (the same
    // never-clobber rule this endpoint already applies to `bol`).
    if (match.statusText) {
      fields.shipmentStatus = normalizeCarrierStatus(match.statusText);
      fields.shipmentStatusAt = new Date();
      // Always replaced; the status path refreshes this on every check. See the
      // note in ./shipment-write for why it is not the same column as below.
      fields.shipmentStatusText = match.statusText;
      if (!line.deliveryUpdate || line.deliveryUpdate.trim() === "") {
        fields.deliveryUpdate = match.statusText;
      }
    }
    if (match.etaDate) fields.shipmentEta = match.etaDate;

    // The handover date, when the mail states one. A price already on the line may
    // have been waiting for exactly that date to be converted. Prices themselves are
    // never taken from here — they come from supplier documents (./purchase-price-write).
    if (match.deliveredAt) fields.deliveredAt = match.deliveredAt;
    Object.assign(
      fields,
      await convertBuyPriceToIls(
        line,
        line.buyPriceForeign,
        line.buyCurrency,
        match.deliveredAt ?? line.deliveredAt,
      ),
    );

    await applyLineFields(
      line,
      fields,
      {
        agent: "bol-tracking",
        emailId: match.sourceEmailId,
        quote: match.sourceQuote,
        carrierStatus: match.statusText,
        confidence: match.confidence,
        // Which key found the line — part of what makes an unattended write
        // reviewable, next to the email it came from.
        matchedBy,
        searchKeys:
          matchedBy === "lineId"
            ? null
            : { pn: match.pn, poNumber: match.poNumber, orderNumber: match.orderNumber },
      },
      "agent:bol-tracking",
    );

    // Keep the cached row in step with what was just written, so a second match
    // for the same line in this batch hits the never-overwrite guard instead of
    // reading a stale empty `bol`.
    byId.set(line.id, { ...line, ...fields } as OrderLine);
    writtenNow.set(lineId, [...(writtenNow.get(lineId) ?? []), match.sourceEmailId]);
    results.push({ lineId, status: "written", matchedBy });
  }

  const written = results.filter((r) => r.status === "written").length;
  if (written > 0) {
    revalidatePath("/");
    revalidatePath("/orders");
    revalidatePath("/monthly");
    revalidatePath("/bol");
    // A courier may already have billed this waybill: its shipment sat unplaced
    // until the number reached the line, and now it can land as a shipping cost.
    await allocatePendingCourierShipments();
  }

  return { ok: true, written, skipped: results.length - written, results };
}
