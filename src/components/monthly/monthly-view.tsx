"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  Coins,
  Download,
  FileSearch,
  ListOrdered,
  Search,
  ShoppingCart,
  Truck,
  X,
} from "lucide-react";
import { LineEditSheet } from "@/components/lines/line-edit-sheet";
import { PageHeader } from "@/components/shell/page-header";
import { StatCard, StatGrid } from "@/components/shell/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Group } from "@/components/ui/group";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import type { LineRow } from "@/db/queries";
import { downloadCsv, toCsv, type CsvCell } from "@/lib/csv";
import { formatDate, formatILS, formatMonth } from "@/lib/format";
import { comparePurchaseOrder, type ReferenceRates } from "@/lib/po-compare";
import { lineProfit, lineValue } from "@/lib/profit";
import {
  SHIPMENT_STATUS_LABELS,
  asShipmentStatus,
} from "@/lib/shipment-status";
import { cn } from "@/lib/utils";
import { MonthlySummaryTable, type MonthlyComputedRow } from "./monthly-summary-table";

/** The Hebrew label for the export; blank rather than a raw enum for an unknown status. */
function shipmentStatusLabel(status: string | null): string {
  const known = asShipmentStatus(status);
  return known ? SHIPMENT_STATUS_LABELS[known] : "";
}

export function MonthlyView({
  rows,
  months,
  selected,
  referenceRates,
}: {
  rows: LineRow[];
  months: string[];
  selected: string;
  /** Latest rate per currency, for comparing hand-typed shekels with a foreign PO. */
  referenceRates: ReferenceRates;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<LineRow | null>(null);
  // The ledger used to be closed-lines-only, which hid the running month
  // entirely. Open lines are in by default now; the switch brings back the
  // "finished business" view without changing which months exist.
  const [includeOpen, setIncludeOpen] = useState(true);
  // Lines where what was typed by hand disagrees with our purchase order to the
  // supplier — the review the office does after entering a month's figures.
  const [gapsOnly, setGapsOnly] = useState(false);
  const [search, setSearch] = useState("");

  // The search narrows the ledger itself, not just the table: the totals and the
  // CSV are built from `computed`, so "how much did this customer buy in August"
  // is one query away instead of an export plus a spreadsheet.
  const computed = useMemo<MonthlyComputedRow[]>(() => {
    const q = search.trim().toLowerCase();
    return rows
      .filter((row) => includeOpen || !row.isOpen)
      .filter(
        (row) =>
          !q ||
          [
            row.customerName,
            row.orderNumber,
            row.pn,
            row.sku,
            row.poNumber,
            row.supplier,
            row.bol,
            row.notes,
          ].some((v) => v?.toLowerCase().includes(q)),
      )
      .map((row) => ({
        ...row,
        sale: lineValue(row),
        profit: lineProfit(row),
        po: comparePurchaseOrder(row, referenceRates),
      }))
      .filter((row) => !gapsOnly || row.po.mismatch);
  }, [rows, includeOpen, search, gapsOnly, referenceRates]);

  const gapsInMonth = useMemo(
    () =>
      rows.filter(
        (row) => (includeOpen || !row.isOpen) && comparePurchaseOrder(row, referenceRates).mismatch,
      ).length,
    [rows, includeOpen, referenceRates],
  );

  const searching = search.trim() !== "";

  /** Open lines in the month vs. open lines actually on screen — the totals talk
   *  about what is shown, the empty state about what is being hidden. */
  const openInMonth = useMemo(() => rows.filter((r) => r.isOpen).length, [rows]);
  const openShown = useMemo(() => computed.filter((r) => r.isOpen).length, [computed]);

  const totals = useMemo(() => {
    let sale = 0;
    let profit = 0;
    let shipping = 0;
    let pendingCount = 0;
    let missingShipping = 0;
    for (const row of computed) {
      if (row.sale !== null) sale += row.sale;
      if (row.profit === null) pendingCount++;
      else profit += row.profit;
      const rowShipping = row.shippingCost === null ? null : parseFloat(row.shippingCost);
      if (rowShipping !== null && !Number.isNaN(rowShipping)) shipping += rowShipping;
      else missingShipping++;
    }
    return { sale, profit, shipping, pendingCount, missingShipping };
  }, [computed]);

  function exportCsv() {
    // Everything the old order-tracking spreadsheet carried, including the
    // columns this export used to drop: the purchase order the search runs on,
    // the foreign price with the rate it was converted at, and what the purchase
    // order itself said next to what was entered by hand.
    const headers = [
      "לקוח", "מס' הזמנה", "תאריך קבלת ההזמנה", "מקור התאריך", "סטטוס", "P/N", "ספק",
      "הזמנת רכש", "כמות", "כמות בהזמנת הרכש", "מחיר מכירה ליח'", "מחיר קנייה ליח' (₪)",
      "מחיר קנייה ליח' (מטבע זר)", "מטבע", "שער יציג", "תאריך השער",
      "מחיר ליח' בהזמנת הרכש", "מטבע הזמנת הרכש", "פער מול הזמנת הרכש",
      "משלוח", "סך מכירה", "רווח",
      "שטר מטען", "בלדר", "סטטוס משלוח", "תיאור מהמוביל", "תאריך מסירה", "הערות",
    ];
    const body: CsvCell[][] = computed.map((row) => [
      row.customerName,
      row.orderNumber,
      formatDate(row.receivedDate),
      row.orderDate === null ? "מועד קליטה" : "מסמך ההזמנה",
      row.isOpen ? "פתוחה" : "סגורה",
      row.pn,
      row.supplier,
      row.poNumber,
      row.qty,
      row.poQty,
      row.unitPrice,
      row.buyPrice,
      row.buyPriceForeign,
      row.buyPriceForeign ? (row.buyCurrency ?? "USD") : null,
      row.fxRate,
      row.fxRateDate,
      row.poUnitCost,
      row.poCurrency,
      [
        row.po.qty.check === "mismatch" ? "כמות" : null,
        row.po.price.check === "mismatch" ? "מחיר" : null,
      ]
        .filter(Boolean)
        .join(" + "),
      row.shippingCost,
      row.sale?.toFixed(2),
      row.profit === null ? "ממתין" : row.profit.toFixed(2),
      row.bol,
      row.carrier,
      shipmentStatusLabel(row.shipmentStatus),
      row.shipmentStatusText,
      row.deliveredAt,
      row.notes,
    ]);
    downloadCsv(`סיכום-${selected}.csv`, toCsv(headers, body));
  }

  // `months` is newest first, so "earlier" is one step further down the list.
  const index = months.indexOf(selected);
  const earlier = index >= 0 && index < months.length - 1 ? months[index + 1] : null;
  const later = index > 0 ? months[index - 1] : null;
  const goTo = (ym: string) => router.push(`/monthly?month=${ym}`);
  const monthItems = months.map((m) => ({ value: m, label: formatMonth(m) }));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="סיכום חודשי"
        icon={CalendarRange}
        description={
          <>
            לפי חודש קבלת ההזמנה מהלקוח
            {includeOpen ? " · כולל שורות פתוחות" : " · שורות סגורות בלבד"}
            {searching && " · הסכומים מסוננים לפי החיפוש"}
          </>
        }
        actions={
          <>
            <Group aria-label="בחירת חודש">
              <Button
                variant="outline"
                size="icon"
                aria-label="החודש הקודם"
                disabled={!earlier}
                onClick={() => earlier && goTo(earlier)}
              >
                <ChevronRight />
              </Button>
              <Select
                value={selected}
                items={monthItems}
                onValueChange={(v) => v && goTo(v)}
              >
                <SelectTrigger className="w-40 rounded-none">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {monthItems.map((m) => (
                    <SelectItem key={m.value} value={m.value}>
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                size="icon"
                aria-label="החודש הבא"
                disabled={!later}
                onClick={() => later && goTo(later)}
              >
                <ChevronLeft />
              </Button>
            </Group>
            <Button variant="outline" onClick={exportCsv} disabled={computed.length === 0}>
              <Download />
              ייצוא CSV
            </Button>
          </>
        }
      >
        <StatGrid>
          <StatCard
            label='סה"כ מכירות'
            icon={ShoppingCart}
            value={<span dir="ltr">{formatILS(totals.sale)}</span>}
            hint={openShown > 0 ? `כולל ${openShown} שורות שעדיין פתוחות` : "שורות סגורות"}
          />
          <StatCard
            label='סה"כ רווח'
            icon={Coins}
            tone={totals.profit >= 0 ? "success" : "danger"}
            value={
              <span
                dir="ltr"
                className={totals.profit >= 0 ? "text-success-foreground" : "text-destructive-foreground"}
              >
                {formatILS(totals.profit)}
              </span>
            }
            hint={
              totals.pendingCount > 0 ? (
                <span className="text-warning-foreground">
                  {totals.pendingCount} שורות ממתינות למחיר קנייה
                </span>
              ) : totals.sale > 0 ? (
                `שיעור רווח ${((totals.profit / totals.sale) * 100).toFixed(1)}%`
              ) : undefined
            }
          />
          <StatCard
            label="עלות משלוח"
            icon={Truck}
            tone="info"
            value={<span dir="ltr">{formatILS(totals.shipping)}</span>}
            hint={
              totals.missingShipping > 0 ? (
                <span className="text-warning-foreground">
                  {totals.missingShipping} שורות בלי עלות משלוח
                </span>
              ) : undefined
            }
          />
          <StatCard
            label="שורות"
            icon={ListOrdered}
            tone="muted"
            value={computed.length}
            hint={formatMonth(selected)}
          />
        </StatGrid>
      </PageHeader>

      {/* ---- toolbar: search narrows the ledger, switches change what's in it ---- */}
      <div className="flex flex-col gap-3 rounded-xl border bg-card p-2 shadow-xs/5 md:flex-row md:items-center">
        <InputGroup className="md:max-w-md md:flex-1">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            placeholder={`חיפוש לקוח / מס' הזמנה / P/N / מק"ט / ספק / שטר מטען / הערות...`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="חיפוש בסיכום החודשי"
          />
          {searching && (
            <InputGroupAddon align="inline-end">
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={() => setSearch("")}
                aria-label="נקה חיפוש"
              >
                <X />
              </Button>
            </InputGroupAddon>
          )}
        </InputGroup>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-2 md:ms-auto">
          <Label className="cursor-pointer gap-2 text-sm font-normal text-muted-foreground">
            <Switch checked={includeOpen} onCheckedChange={(v) => setIncludeOpen(v)} />
            כולל פתוחות
          </Label>
          <Tooltip>
            <TooltipTrigger
              render={
                <Label
                  className={cn(
                    "cursor-pointer gap-2 text-sm font-normal",
                    gapsInMonth > 0 ? "text-warning-foreground" : "text-muted-foreground",
                  )}
                />
              }
            >
              <Switch checked={gapsOnly} onCheckedChange={(v) => setGapsOnly(v)} />
              רק פערים מול הזמנת רכש
              <Badge variant={gapsInMonth > 0 ? "warning" : "secondary"} className="tabular-nums">
                {gapsInMonth}
              </Badge>
            </TooltipTrigger>
            <TooltipPopup>
              שורות שבהן הכמות או המחיר שהוזנו שונים ממה שמופיע בהזמנת הרכש לספק
            </TooltipPopup>
          </Tooltip>
        </div>
      </div>

      {computed.length === 0 ? (
        <Empty className="rounded-2xl border border-dashed py-16">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileSearch />
            </EmptyMedia>
            <EmptyTitle>אין מה להציג</EmptyTitle>
            <EmptyDescription>
              {gapsOnly
                ? `אין פערים מול הזמנות הרכש בחודש ${formatMonth(selected)}.`
                : searching
                ? `לא נמצאו שורות התואמות לחיפוש בחודש ${formatMonth(selected)}.`
                : includeOpen
                  ? `אין שורות בחודש ${formatMonth(selected)}.`
                  : `אין שורות סגורות בחודש ${formatMonth(selected)}${
                      openInMonth > 0 ? ` (${openInMonth} שורות פתוחות מוסתרות)` : ""
                    }.`}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <MonthlySummaryTable rows={computed} onEdit={setEditing} />
      )}

      <LineEditSheet
        line={editing}
        onClose={() => setEditing(null)}
        referenceRates={referenceRates}
      />
    </div>
  );
}
