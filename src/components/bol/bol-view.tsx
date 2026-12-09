"use client";

import { useMemo, useState } from "react";
import {
  ChevronDown,
  Download,
  FileCheck2,
  FileWarning,
  Layers,
  Plane,
  Search,
  SearchX,
  Truck,
  X,
} from "lucide-react";
import { LineEditSheet } from "@/components/lines/line-edit-sheet";
import { PageHeader } from "@/components/shell/page-header";
import { StatCard, StatGrid } from "@/components/shell/stat-card";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Menu, MenuGroup, MenuGroupLabel, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Switch } from "@/components/ui/switch";
import type { LineRow } from "@/db/queries";
import { hasBol } from "@/lib/bol";
import { downloadCsv, toCsv, type CsvCell } from "@/lib/csv";
import { formatDate, formatNumber } from "@/lib/format";
import { SHIPMENT_STATUS_LABELS, asShipmentStatus } from "@/lib/shipment-status";
import { BolTable } from "./bol-table";

export function BolView({ lines }: { lines: LineRow[] }) {
  const [search, setSearch] = useState("");
  const [missingOnly, setMissingOnly] = useState(false);
  // The screen opens on what is still en route — the reason to look at it at all.
  // The other two views (everything, missing-only) stay one toggle away.
  const [inAirOnly, setInAirOnly] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<LineRow | null>(null);

  const scoped = useMemo(
    () => lines.filter((line) => line.isOpen !== showArchived),
    [lines, showArchived],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scoped.filter((line) => {
      if (missingOnly && hasBol(line)) return false;
      if (inAirOnly && !isInAir(line)) return false;
      if (!q) return true;
      return [
        line.customerName,
        line.orderNumber,
        line.pn,
        line.poNumber,
        line.supplier,
        line.bol,
        line.carrier,
        // Searchable now that it is on screen: "נתקע במכס" is a thing to look for.
        line.deliveryUpdate,
        line.shipmentStatusText,
      ].some((v) => v?.toLowerCase().includes(q));
    });
  }, [scoped, search, missingOnly, inAirOnly]);

  const stats = useMemo(() => {
    const withBol = scoped.filter(hasBol).length;
    return {
      total: scoped.length,
      withBol,
      missing: scoped.length - withBol,
      inAir: scoped.filter(isInAir).length,
    };
  }, [scoped]);

  /**
   * Every line that holds a bill of lading, open and archived alike, ignoring
   * every filter on screen.
   *
   * Kept separate from exporting the view, because the two are genuinely
   * different questions and only one of them was answerable before: the screen
   * opens on "in the air" only, and the archive toggle shows open *or* closed but
   * never both — so no combination of the controls could produce the whole list.
   * An export named "all" that quietly hands over a subset is worse than no
   * export, because the file looks complete.
   */
  const allWithBol = useMemo(() => lines.filter(hasBol), [lines]);

  function exportRows(rows: LineRow[], filename: string) {
    const headers = [
      "לקוח", "מס' הזמנה", "תאריך הזמנה", "סטטוס שורה", "P/N", "הזמנת רכש", "ספק",
      "שטר מטען", "חברת הובלה", "סטטוס משלוח", "תיאור מהמוביל", "תאריך מסירה",
      "עדכון אספקה", "צפי הגעה", "מקור", "ודאות", "תאריך יעד",
    ];
    const body: CsvCell[][] = rows.map((line) => [
      line.customerName,
      line.orderNumber,
      formatDate(line.orderDate),
      line.isOpen ? "פתוחה" : "בארכיון",
      line.pn,
      line.poNumber,
      line.supplier,
      line.bol,
      line.carrier,
      // The Hebrew label, not the raw enum: a person reads this file.
      hasBol(line) ? statusLabel(line.shipmentStatus) : "",
      line.shipmentStatusText,
      formatDate(line.deliveredAt),
      line.deliveryUpdate,
      formatDate(line.shipmentEta),
      hasBol(line) ? (line.bolSource === "auto" ? "אוטומטי" : "ידני") : "",
      // Only meaningful on an automatic fill, and worth having: a low value is a
      // number the matcher was unsure of, and this file is where an audit starts.
      line.bolSource === "auto" ? line.bolConfidence : "",
      formatDate(line.contractDueDate),
    ]);
    downloadCsv(filename, toCsv(headers, body));
  }

  // The two switches were mutually exclusive, so they read as one three-way view.
  const view = inAirOnly ? "air" : missingOnly ? "missing" : "all";
  function setView(next: "air" | "missing" | "all") {
    setInAirOnly(next === "air");
    // mutually exclusive: a missing BOL is not in the air
    setMissingOnly(next === "missing");
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        icon={Truck}
        title="שטרי מטען"
        description="מספרי המשלוח לכל שורה — מולאו אוטומטית על ידי מעקב המשלוחים או ידנית"
        actions={
          <>
            <Label
              className="flex h-9 cursor-pointer items-center gap-2 rounded-lg border bg-card px-3 text-sm font-normal text-muted-foreground shadow-xs/5 sm:h-8"
            >
              <Switch id="archived" checked={showArchived} onCheckedChange={setShowArchived} />
              הצג ארכיון
            </Label>
            <Menu>
              <MenuTrigger render={<Button variant="outline" disabled={allWithBol.length === 0} />}>
                <Download />
                ייצוא CSV
                <ChevronDown className="opacity-60" />
              </MenuTrigger>
              {/* Each scope carries its row count, so which file is the complete
                  one is visible before clicking rather than after opening it. */}
              <MenuPopup align="end">
                <MenuGroup>
                  <MenuGroupLabel>מה לייצא</MenuGroupLabel>
                  <MenuItem onClick={() => exportRows(allWithBol, "שטרי-מטען-הכל.csv")}>
                    כל שטרי המטען
                    <span className="ms-auto ps-4 text-xs tabular-nums text-muted-foreground">
                      {allWithBol.length}
                    </span>
                  </MenuItem>
                  <MenuItem
                    disabled={filtered.length === 0}
                    onClick={() => exportRows(filtered, "שטרי-מטען-מסונן.csv")}
                  >
                    מה שמוצג כרגע
                    <span className="ms-auto ps-4 text-xs tabular-nums text-muted-foreground">
                      {filtered.length}
                    </span>
                  </MenuItem>
                </MenuGroup>
              </MenuPopup>
            </Menu>
          </>
        }
      >
        <StatGrid>
          <StatCard
            icon={Plane}
            label="באוויר"
            value={formatNumber(stats.inAir)}
            tone="info"
            onClick={() => setView(view === "air" ? "all" : "air")}
            active={view === "air"}
          />
          <StatCard
            icon={FileCheck2}
            label="עם שטר מטען"
            value={formatNumber(stats.withBol)}
            tone="success"
          />
          <StatCard
            icon={FileWarning}
            label="חסרים"
            value={formatNumber(stats.missing)}
            tone={stats.missing > 0 ? "warning" : "muted"}
            onClick={() => setView(view === "missing" ? "all" : "missing")}
            active={view === "missing"}
          />
          <StatCard
            icon={Layers}
            label={showArchived ? "שורות בארכיון" : "שורות פתוחות"}
            value={formatNumber(stats.total)}
            tone="muted"
          />
        </StatGrid>
      </PageHeader>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <InputGroup className="lg:max-w-lg">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            placeholder="חיפוש לקוח / מס' הזמנה / P/N / הזמנת רכש / ספק / שטר מטען / סטטוס..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="חיפוש"
          />
          {search && (
            <InputGroupAddon align="inline-end">
              <Button variant="ghost" size="icon-xs" aria-label="ניקוי החיפוש" onClick={() => setSearch("")}>
                <X />
              </Button>
            </InputGroupAddon>
          )}
        </InputGroup>
        <SegmentedControl aria-label="תצוגה">
          {(
            [
              { value: "air", label: "רק באוויר", icon: Plane },
              { value: "missing", label: "רק חסרי שטר מטען", icon: FileWarning },
              { value: "all", label: "הכל", icon: Layers },
            ] as const
          ).map((option) => (
            <SegmentedControlItem
              key={option.value}
              data-pressed={view === option.value ? "" : undefined}
              aria-pressed={view === option.value}
              onClick={() => setView(option.value)}
            >
              <option.icon />
              {option.label}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
        <span className="text-xs text-muted-foreground tabular-nums lg:ms-auto">
          {formatNumber(filtered.length)} שורות מוצגות
        </span>
      </div>

      {filtered.length === 0 ? (
        <Empty className="rounded-2xl border border-dashed bg-card/50 py-16">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              {lines.length === 0 ? <Truck /> : inAirOnly && !search ? <Plane /> : <SearchX />}
            </EmptyMedia>
            <EmptyTitle>
              {lines.length === 0
                ? "אין עדיין שורות"
                : inAirOnly && !search
                  ? "אין משלוחים באוויר"
                  : "אין תוצאות"}
            </EmptyTitle>
            <EmptyDescription>
              {lines.length === 0
                ? "אין עדיין שורות במערכת."
                : inAirOnly && !search
                  ? "אין משלוחים באוויר. שורה נכללת כאן כשיש לה שטר מטען והיא עוד לא נמסרה."
                  : "לא נמצאו שורות מתאימות לחיפוש או לסינון."}
            </EmptyDescription>
          </EmptyHeader>
          {lines.length > 0 && view !== "all" && (
            <EmptyContent>
              <Button variant="outline" onClick={() => setView("all")}>
                הצג את כל השורות
              </Button>
            </EmptyContent>
          )}
        </Empty>
      ) : (
        <BolTable rows={filtered} onEdit={setEditing} />
      )}

      <LineEditSheet line={editing} onClose={() => setEditing(null)} />
    </div>
  );
}

/**
 * In the air: we hold a tracking number and the shipment has not landed.
 *
 * Mirrors getBolWorklist's exclusions — a line a human already marked הגיע needs no
 * tracking. A BOL whose status never got classified (shipment_status null) counts
 * as in the air on purpose: an untracked shipment is the one worth chasing, and
 * hiding it would be the worse error.
 */
function isInAir(line: LineRow): boolean {
  if (!hasBol(line)) return false;
  if (line.shipmentStatus === "delivered") return false;
  if (line.manualStatus === "הגיע") return false;
  return true;
}

/** The Hebrew label for a shipment status; empty for one that was never classified. */
function statusLabel(status: string | null): string {
  const known = asShipmentStatus(status);
  return known ? SHIPMENT_STATUS_LABELS[known] : "";
}
