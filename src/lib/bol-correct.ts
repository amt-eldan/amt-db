/**
 * Corrects (replaces or clears) a bill of lading that is already on a line.
 *
 * writeBolMatches never overwrites `bol`, and that guarantee stays: this is a
 * separate, explicit door for the case where the number on the line is wrong.
 * Its guards:
 *
 *  - `currentBol` must equal what the line holds now (compared trimmed and
 *    case-insensitively). A correction against a stale read is refused.
 *  - `requestedBy` and `reason` are required and go into audit_log together with
 *    the old and new value, so every correction says who, when and why.
 *  - The tracking state that belonged to the old number (shipment status, its
 *    text, its timestamp, ETA) is cleared — it described a different shipment.
 *    `delivered_at` and the exchange rate it picked are left alone; a person
 *    reviews those.
 *  - Closed lines are refused.
 *
 * Callers own authentication.
 */

import { inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { orderLines, type OrderLine } from "@/db/schema";
import { applyLineFields } from "./line-fields";
import { dismissBol } from "./shipments";
import type { BolCorrectionInput } from "./validation";

export interface BolCorrectionResult {
  lineId: number;
  status: "corrected" | "unchanged" | "skipped";
  from?: string | null;
  to?: string | null;
  reason?: string;
}

const norm = (s: string | null | undefined) => (s ?? "").trim().toUpperCase();

export async function correctBols(
  corrections: BolCorrectionInput[],
  actor: `agent:${string}` | "user" = "agent:bol-correct",
) {
  const results: BolCorrectionResult[] = [];
  const ids = [...new Set(corrections.map((c) => c.lineId))];
  const byId = new Map<number, OrderLine>();
  if (ids.length > 0) {
    const found = await db.select().from(orderLines).where(inArray(orderLines.id, ids));
    for (const line of found) byId.set(line.id, line);
  }

  for (const c of corrections) {
    const line = byId.get(c.lineId);
    if (!line) {
      results.push({ lineId: c.lineId, status: "skipped", reason: "line not found" });
      continue;
    }
    if (!line.isOpen) {
      results.push({ lineId: c.lineId, status: "skipped", reason: "line is closed" });
      continue;
    }
    if (norm(line.bol) !== norm(c.currentBol)) {
      results.push({
        lineId: c.lineId,
        status: "skipped",
        from: line.bol,
        reason: `currentBol does not match the line (line holds ${line.bol ?? "nothing"})`,
      });
      continue;
    }
    const to = c.newBol ?? null;
    if (norm(to) === norm(line.bol) && (!c.carrier || c.carrier === line.carrier)) {
      results.push({ lineId: c.lineId, status: "unchanged", from: line.bol, to });
      continue;
    }

    const fields: Record<string, unknown> = {
      bol: to,
      bolSource: to ? "manual" : null,
      bolConfidence: null,
      shipmentStatus: null,
      shipmentStatusAt: null,
      shipmentStatusText: null,
      shipmentEta: null,
      ...(line.bol?.trim() && { dismissedBols: dismissBol(line, line.bol) }),
    };
    if (c.carrier) fields.carrier = c.carrier;
    else if (!to) fields.carrier = null;

    await applyLineFields(
      line,
      fields,
      {
        agent: "bol-correct",
        correction: true,
        requestedBy: c.requestedBy,
        reason: c.reason,
        emailId: c.sourceEmailId,
        quote: c.sourceQuote,
      },
      actor,
    );
    byId.set(line.id, { ...line, ...fields } as OrderLine);
    results.push({ lineId: c.lineId, status: "corrected", from: line.bol, to });
  }

  const corrected = results.filter((r) => r.status === "corrected").length;
  if (corrected > 0) {
    revalidatePath("/");
    revalidatePath("/orders");
    revalidatePath("/bol");
  }
  return {
    ok: true as const,
    corrected,
    unchanged: results.filter((r) => r.status === "unchanged").length,
    skipped: results.filter((r) => r.status === "skipped").length,
    results,
  };
}
