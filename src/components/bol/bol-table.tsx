"use client";

import { Bot, Check, Copy, PenLine } from "lucide-react";
import { useState } from "react";
import { EditButton } from "@/components/lines/edit-button";
import { LateDeliveryBadge } from "@/components/lines/late-delivery-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "@/components/ui/popover";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import type { LineRow } from "@/db/queries";
import { hasBol } from "@/lib/bol";
import { cn } from "@/lib/utils";
import { formatDate, formatTimestamp } from "@/lib/format";
import {
  SHIPMENT_STATUS_LABELS,
  SHIPMENT_STATUS_UNKNOWN_LABEL,
  type ShipmentStatus,
} from "@/lib/shipment-status";

export function BolTable({
  rows,
  onEdit,
}: {
  rows: LineRow[];
  onEdit: (row: LineRow) => void;
}) {
  return (
    <>
      {/* Desktop table */}
      <div className="hidden overflow-hidden rounded-2xl border bg-card shadow-xs/5 md:block">
        {/* Capped height so the header can stick while the rows scroll under it:
            the table's own container is the scroll box. */}
        <Table render={<div className="max-h-[70vh] overflow-auto scrollbar-thin" />}>
          <TableHeader className="sticky top-0 z-10 bg-card/95 backdrop-blur-sm shadow-[0_1px_0_var(--border)] [&_tr]:border-b-0">
            <TableRow className="hover:bg-transparent">
              <TableHead className="ps-4">לקוח</TableHead>
              <TableHead>מס&apos; הזמנה</TableHead>
              <TableHead>תאריך</TableHead>
              <TableHead>P/N</TableHead>
              <TableHead>ספק</TableHead>
              <TableHead>שטר מטען</TableHead>
              <TableHead>חברת הובלה</TableHead>
              <TableHead>סטטוס משלוח</TableHead>
              <TableHead>עדכון אספקה</TableHead>
              <TableHead>צפי הגעה</TableHead>
              <TableHead>מקור</TableHead>
              <TableHead className="w-20 pe-4">
                <span className="sr-only">פעולות</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.lineId} className={cn(!row.isOpen && "text-muted-foreground")}>
                <TableCell className="ps-4 font-medium">{row.customerName}</TableCell>
                <TableCell dir="ltr" className="text-end tabular-nums">{row.orderNumber}</TableCell>
                <TableCell dir="ltr" className="text-end tabular-nums text-muted-foreground">
                  {formatDate(row.orderDate)}
                </TableCell>
                <TableCell dir="ltr" className="text-end">{row.pn ?? "—"}</TableCell>
                <TableCell>{row.supplier ?? <span className="text-muted-foreground">—</span>}</TableCell>
                <TableCell>
                  <BolChip row={row} />
                </TableCell>
                <TableCell>{row.carrier ?? <span className="text-muted-foreground">—</span>}</TableCell>
                <TableCell className="align-top">
                  <ShipmentStatusBadge row={row} />
                </TableCell>
                <TableCell className="align-top">
                  {/* The width lives on a div, not the cell: CSS ignores max-width
                      on a table cell in auto layout, so the text would push the
                      whole table sideways instead of wrapping. */}
                  <div className="w-56 whitespace-normal leading-snug">
                    <DeliveryUpdate text={row.deliveryUpdate} />
                  </div>
                </TableCell>
                <TableCell dir="ltr" className="text-end tabular-nums">
                  {formatDate(row.shipmentEta)}
                </TableCell>
                <TableCell>
                  <BolSource row={row} />
                </TableCell>
                <TableCell className="pe-4">
                  <EditButton onClick={() => onEdit(row)} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {/* Mobile cards */}
      <div className="flex flex-col gap-2.5 md:hidden">
        {rows.map((row) => (
          <article key={row.lineId} className="flex flex-col gap-2.5 rounded-xl border bg-card p-3.5 shadow-xs/5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate font-medium" dir="ltr">{row.pn ?? row.orderNumber}</p>
                <p className="truncate text-xs text-muted-foreground">{row.customerName}</p>
              </div>
              <BolChip row={row} />
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span dir="ltr" className="text-start">#{row.orderNumber}</span>
              <span>ספק: {row.supplier ?? "—"}</span>
              <span>הובלה: {row.carrier ?? "—"}</span>
              <span>
                צפי: <bdi dir="ltr">{formatDate(row.shipmentEta)}</bdi>
              </span>
              {row.shipmentStatusAt && (
                <span className="col-span-2">
                  עדכון: <bdi dir="ltr">{formatTimestamp(row.shipmentStatusAt)}</bdi>
                </span>
              )}
              {row.shipmentStatusText && (
                <span className="col-span-2 flex min-w-0 gap-1">
                  <span className="shrink-0">המוביל:</span>
                  <span className="min-w-0 flex-1" dir="ltr">
                    <ClampedText text={row.shipmentStatusText} lines="line-clamp-2" />
                  </span>
                </span>
              )}
              {row.deliveryUpdate && (
                <span className="col-span-2 flex min-w-0 gap-1">
                  <span className="shrink-0">אספקה:</span>
                  <span className="min-w-0 flex-1">
                    <DeliveryUpdate text={row.deliveryUpdate} />
                  </span>
                </span>
              )}
            </div>
            <div className="flex items-center justify-between gap-2 border-t pt-2.5">
              <EditButton onClick={() => onEdit(row)} />
              <div className="flex items-center gap-2">
                <ShipmentStatusBadge row={row} compact />
                <BolSource row={row} />
              </div>
            </div>
          </article>
        ))}
      </div>
    </>
  );
}

/**
 * The tracking number as a mono chip with a copy button beside it — the number
 * is usually wanted on a carrier's site, not read off the screen.
 */
function BolChip({ row }: { row: LineRow }) {
  const [copied, setCopied] = useState(false);
  if (!hasBol(row)) {
    return <Badge variant="warning">חסר</Badge>;
  }
  const bol = row.bol!.trim();
  return (
    <span className="group/bol inline-flex items-center gap-0.5">
      <Badge variant="outline" dir="ltr" className="max-w-40 truncate font-mono">
        {bol}
      </Badge>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="העתקת שטר המטען"
              className="opacity-60 transition-opacity group-hover/bol:opacity-100 focus-visible:opacity-100"
              onClick={() => {
                void navigator.clipboard?.writeText(bol).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                });
              }}
            />
          }
        >
          {copied ? <Check className="text-success" /> : <Copy />}
        </TooltipTrigger>
        <TooltipPopup>{copied ? "הועתק" : "העתקה"}</TooltipPopup>
      </Tooltip>
    </span>
  );
}

/**
 * The normalized shipment status. A line holding a BOL but no readable status
 * reads "לא ידוע" rather than being dressed up as in transit — the normalization
 * exists for filtering, and the carrier's own wording stays reachable in the
 * "עדכון אספקה" column next door.
 *
 * "נמסר" is green here for the same reason it is green on the orders screen: it
 * is the one status that means the goods arrived, and two screens disagreeing
 * about what green means is worse than either choice.
 */
function ShipmentStatusBadge({ row, compact }: { row: LineRow; compact?: boolean }) {
  if (!hasBol(row)) return <span className="text-muted-foreground">—</span>;

  const status = row.shipmentStatus;
  const known = status !== null && status in SHIPMENT_STATUS_LABELS;
  const label = known
    ? SHIPMENT_STATUS_LABELS[status as ShipmentStatus]
    : SHIPMENT_STATUS_UNKNOWN_LABEL;

  const variant =
    status === "exception" ? "error" : status === "delivered" ? "success" : known ? "info" : "outline";

  return (
    <div className={cn("flex flex-col gap-1", !compact && "w-44")}>
      <span className="flex flex-wrap items-center gap-1">
        <Badge variant={variant} className={cn("whitespace-nowrap", !known && "text-muted-foreground")}>
          <span
            aria-hidden
            className={cn(
              "size-1.5 rounded-full bg-current",
              status !== "delivered" && status !== "exception" && known && "animate-pulse",
            )}
          />
          {label}
        </Badge>
        {row.deliveredAt && (
          <span className="text-xs text-muted-foreground tabular-nums" dir="ltr">
            {formatDate(row.deliveredAt)}
          </span>
        )}
        <LateDeliveryBadge line={row} />
      </span>
      {/* What the carrier itself said, under what we made of it. The badge is a
          three-value enum, and "באוויר" does not distinguish a parcel that left
          the warehouse this morning from one held at customs for a week. */}
      {!compact && row.shipmentStatusText && (
        <span className="whitespace-normal text-xs leading-snug text-muted-foreground" dir="ltr">
          <ClampedText text={row.shipmentStatusText} lines="line-clamp-2" />
        </span>
      )}
    </div>
  );
}

/**
 * The free-text supply update, in the main table rather than behind the edit
 * sheet — it is what the carrier last said, and reading it is the reason to open
 * this screen. Wraps to at most three lines so one chatty carrier cannot stretch
 * every row, with the full text a click away for the ones that get cut.
 *
 * `break-words` matters: a tracking URL or a long unbroken token has no space to
 * wrap at, and without it the line would overflow its container.
 */
/**
 * Long text in a narrow cell: clamped, with the whole thing one click away.
 *
 * Shared by the human's delivery note and the carrier's own wording — both are
 * free text of unpredictable length in a table that must not scroll sideways.
 */
function ClampedText({ text, lines = "line-clamp-3" }: { text: string; lines?: string }) {
  return (
    <Popover>
      <PopoverTrigger
        className={cn(
          "block w-full cursor-pointer text-start break-words decoration-dotted underline-offset-2 hover:underline",
          lines,
        )}
      >
        {text}
      </PopoverTrigger>
      <PopoverPopup className="w-80 max-h-80 overflow-y-auto text-sm whitespace-pre-wrap break-words">
        {text}
      </PopoverPopup>
    </Popover>
  );
}

function DeliveryUpdate({ text }: { text: string | null }) {
  if (!text?.trim()) return <span className="text-muted-foreground">—</span>;
  return <ClampedText text={text} />;
}

function BolSource({ row }: { row: LineRow }) {
  if (!hasBol(row)) return <span className="text-muted-foreground">—</span>;
  if (row.bolSource === "auto") {
    return (
      <Badge variant="info" className="whitespace-nowrap">
        <Bot />
        אוטומטי
        {row.bolConfidence && <bdi dir="ltr" className="tabular-nums opacity-80">({row.bolConfidence})</bdi>}
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className="whitespace-nowrap">
      <PenLine />
      ידני
    </Badge>
  );
}
