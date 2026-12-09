"use client";

import React, { useState } from "react";
import { Check, ChevronDown, ChevronUp, Plus, Trash2, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  acceptGuess,
  allocationTotals,
  isLowConfidence,
  type CourierLineOption,
} from "@/lib/courier-match";
import { formatILS } from "@/lib/format";
import type { CourierChargeInput, CourierShipmentInput } from "@/lib/validation";
import { cn } from "@/lib/utils";
import { LinePicker } from "./line-picker";
import { ChargeSummary, ShipmentChargesEditor } from "./shipment-charges-editor";

const emptyShipment: CourierShipmentInput = {
  bol: null,
  reference: null,
  customsDeclaration: null,
  shipper: null,
  shipmentDate: null,
  description: null,
  amount: null,
  charges: [],
  lineId: null,
  // No decision yet: a row added by hand whose line is not known (the waybill has
  // not reached any line) stays open to the automatic second look, which places it
  // once the number arrives. Picking or clearing a line is what records a decision.
  matchedBy: null,
};

/**
 * The split: one row per charge on the invoice, each pointing at the order line it
 * belongs to. This table is the whole approval — what is on screen here is what
 * gets written to `order_lines.shipping_cost`, which is what makes the monthly
 * profit of those lines true.
 *
 * Shared by the pending card and by re-allocating an already approved invoice, so
 * both do the arithmetic the same way.
 */
export function ShipmentAllocationTable({
  shipments,
  lines,
  invoiceAmount,
  currency,
  disabled,
  onChange,
}: {
  shipments: CourierShipmentInput[];
  lines: CourierLineOption[];
  invoiceAmount: string | null;
  currency: string;
  disabled?: boolean;
  onChange: (next: CourierShipmentInput[]) => void;
}) {
  const totals = allocationTotals(shipments, invoiceAmount);
  const byId = new Map(lines.map((l) => [l.lineId, l]));
  // Breakdowns start open where there is one to read: it is the answer to "what is
  // this 531.78?", and a reviewer who has to go looking for it will not.
  const [expanded, setExpanded] = useState<Set<number>>(
    () => new Set(shipments.flatMap((s, i) => (s.charges.length > 0 ? [i] : []))),
  );

  function set(index: number, key: keyof CourierShipmentInput, value: string | number | null) {
    onChange(
      shipments.map((s, i) =>
        i === index ? { ...s, [key]: value === "" ? null : value } : s,
      ),
    );
  }

  /**
   * Picking a line is the reviewer taking ownership of it, so it also settles any
   * guess on that row — whether they accepted the suggestion or replaced it.
   *
   * Clearing the line is a decision too, and it is recorded as one: the row becomes
   * `manual` with no line. Left with its old `bol`/`po` tag it would read as "never
   * placed", and the automatic second look (lib/courier-allocate) would put the cost
   * straight back on the line the reviewer just took it off.
   */
  function setLine(index: number, lineId: number | null) {
    onChange(
      shipments.map((s, i) =>
        i !== index
          ? s
          : lineId === null
            ? { ...s, lineId: null, matchedBy: "manual" as const }
            : acceptGuess({ ...s, lineId, matchedBy: s.matchedBy ?? "manual" }),
      ),
    );
  }

  /** Accepting the suggested line as-is: same row, guess settled. */
  function accept(index: number) {
    onChange(shipments.map((s, i) => (i === index ? acceptGuess(s) : s)));
  }

  function setCharges(index: number, charges: CourierChargeInput[]) {
    onChange(shipments.map((s, i) => (i === index ? { ...s, charges } : s)));
  }

  function toggle(index: number) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(index)) next.add(index);
      return next;
    });
  }

  /** Rows are keyed by position, so removing one shifts every state above it. */
  function remove(index: number) {
    setExpanded((prev) => {
      const next = new Set<number>();
      for (const i of prev) {
        if (i < index) next.add(i);
        else if (i > index) next.add(i - 1);
      }
      return next;
    });
    onChange(shipments.filter((_, i) => i !== index));
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
        <Badge variant="info" size="lg" className="font-normal">
          משויך: <bdi dir="ltr" className="font-semibold">{formatILS(totals.allocated)}</bdi>
        </Badge>
        <Badge variant="secondary" size="lg" className="font-normal">
          שורות שיקבלו עלות משלוח: <span className="font-semibold">{totals.lines}</span>
        </Badge>
        {totals.unmatched > 0 && (
          <Badge variant="warning" size="lg" className="font-normal">
            {totals.unmatched} משלוחים ללא שורה
          </Badge>
        )}
        {totals.pendingGuesses > 0 && (
          <Badge variant="warning" size="lg" className="font-normal">
            {totals.pendingGuesses === 1
              ? "שיוך משוער אחד ממתין לאישור"
              : `${totals.pendingGuesses} שיוכים משוערים ממתינים לאישור`}
          </Badge>
        )}
        {totals.vat !== 0 && (
          <Badge variant="secondary" size="lg" className="font-normal">
            מע&quot;מ בפירוט: <bdi dir="ltr" className="font-medium">{formatILS(totals.vat)}</bdi>
          </Badge>
        )}
        {totals.unreconciled > 0 && (
          <Badge variant="warning" size="lg" className="font-normal">
            {totals.unreconciled === 1
              ? "פירוט אחד אינו מסתכם לעלות המשלוח"
              : `${totals.unreconciled} פירוטים אינם מסתכמים לעלות המשלוח`}
          </Badge>
        )}
        {totals.difference !== null && Math.abs(totals.difference) >= 0.01 && (
          <span className="flex items-center gap-1 text-warning-foreground">
            <TriangleAlert className="size-3.5 shrink-0" />
            הפרש מסכום החשבונית: <bdi dir="ltr">{formatILS(totals.difference)}</bdi> (ייתכן שההפרש
            הוא מע&quot;מ)
          </span>
        )}
      </div>

      {currency !== "ILS" && (
        <p className="flex items-center gap-1.5 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive-foreground">
          <TriangleAlert className="size-3.5 shrink-0" />
          החשבונית במטבע {currency} — לא ניתן לשייך עלות משלוח שאינה בשקלים. יש להזין את הסכום
          בשקלים לפני אישור.
        </p>
      )}

      <div className="overflow-hidden rounded-xl border bg-card shadow-xs/5">
        <Table className="scrollbar-thin">
          <TableHeader className="bg-muted/50">
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-40">שטר מטען</TableHead>
              <TableHead className="w-28">אסמכתא</TableHead>
              <TableHead>תיאור</TableHead>
              <TableHead className="w-24">עלות</TableHead>
              <TableHead className="w-64">שורה בהזמנה</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {shipments.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-sm whitespace-normal text-muted-foreground">
                  אין משלוחים בחשבונית. אפשר להוסיף שורה ולשייך את העלות ידנית.
                </TableCell>
              </TableRow>
            )}
            {shipments.map((shipment, i) => {
              const line = shipment.lineId === null ? null : byId.get(shipment.lineId) ?? null;
              const open = expanded.has(i);
              // A placed-but-unaccepted supplier guess. Drives the row tint and the
              // accept affordance below; `allocationsFromShipments` is what actually
              // withholds the money.
              const guess = shipment.lineId !== null && isLowConfidence(shipment.matchedBy);
              return (
              <React.Fragment key={i}>
                <TableRow
                  className={cn(
                    "align-top",
                    shipment.lineId === null && "bg-warning/5",
                    guess && "bg-warning/10",
                  )}
                >
                  <TableCell>
                    <Input
                      size="sm"
                      dir="ltr"
                      disabled={disabled}
                      value={shipment.bol ?? ""}
                      onChange={(e) => set(i, "bol", e.target.value)}
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      size="sm"
                      dir="ltr"
                      disabled={disabled}
                      value={shipment.reference ?? ""}
                      onChange={(e) => set(i, "reference", e.target.value)}
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      size="sm"
                      disabled={disabled}
                      value={shipment.description ?? ""}
                      onChange={(e) => set(i, "description", e.target.value)}
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      size="sm"
                      dir="ltr"
                      className="tabular-nums"
                      inputMode="decimal"
                      placeholder={shipment.charges.length > 0 ? "מסכום הפירוט" : undefined}
                      disabled={disabled}
                      value={shipment.amount ?? ""}
                      onChange={(e) => set(i, "amount", e.target.value)}
                    />
                    <button
                      type="button"
                      className="mt-1.5 flex items-center gap-1 rounded text-[11px] text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      onClick={() => toggle(i)}
                      aria-expanded={open}
                    >
                      {open ? (
                        <ChevronUp className="size-3 shrink-0" />
                      ) : (
                        <ChevronDown className="size-3 shrink-0" />
                      )}
                      {shipment.charges.length === 0 ? (
                        <span>פירוט</span>
                      ) : (
                        <ChargeSummary shipment={shipment} />
                      )}
                    </button>
                  </TableCell>
                  <TableCell>
                    <LinePicker
                      lines={lines}
                      value={shipment.lineId}
                      onChange={(lineId) => setLine(i, lineId)}
                    />
                    {guess && (
                      <div className="mt-1.5 flex flex-col gap-1.5 rounded-lg border border-warning/40 bg-warning/8 p-2">
                        <p className="flex items-start gap-1 text-[11px] whitespace-normal text-warning-foreground">
                          <TriangleAlert className="mt-px size-3 shrink-0" />
                          <span>
                            שיוך משוער — לפי ספק ותאריך בלבד, לא לפי מספר מעקב. העלות{" "}
                            <strong>לא תירשם</strong> עד אישור.
                          </span>
                        </p>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            className="border-warning/50 text-warning-foreground"
                            disabled={disabled}
                            onClick={() => accept(i)}
                          >
                            <Check className="size-3" />
                            מאשר את השיוך
                          </Button>
                          <span className="text-[11px] text-muted-foreground">
                            או בחר שורה אחרת
                          </span>
                        </div>
                      </div>
                    )}
                    {line?.shippingCost && (
                      <p className="mt-1 text-[11px] whitespace-normal text-muted-foreground">
                        לשורה רשומה כבר עלות משלוח {formatILS(line.shippingCost)} — היא תחושב מחדש
                        לפי השיוכים
                      </p>
                    )}
                  </TableCell>
                  <TableCell>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="text-muted-foreground hover:text-destructive"
                      aria-label="הסר משלוח"
                      disabled={disabled}
                      onClick={() => remove(i)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </TableCell>
                </TableRow>
                {open && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={6} className="pt-0 whitespace-normal">
                      <ShipmentChargesEditor
                        shipment={shipment}
                        disabled={disabled}
                        onChange={(charges) => setCharges(i, charges)}
                      />
                    </TableCell>
                  </TableRow>
                )}
              </React.Fragment>
              );
            })}
          </TableBody>
        </Table>
      </div>

      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start gap-1"
        disabled={disabled}
        onClick={() => onChange([...shipments, { ...emptyShipment }])}
      >
        <Plus className="size-3.5" />
        הוסף משלוח
      </Button>
    </div>
  );
}
