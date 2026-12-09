"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Bike,
  Bot,
  ExternalLink,
  FileCheck2,
  Hourglass,
  Pencil,
  Plus,
  ReceiptText,
  Search,
  Split,
  Trash2,
  Truck,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { deleteCourierInvoice } from "@/app/actions/courier";
import { PageHeader } from "@/components/shell/page-header";
import { StatCard, StatGrid } from "@/components/shell/stat-card";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardPanel } from "@/components/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsList, TabsTab } from "@/components/ui/tabs";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import type {
  CourierAllocationRow,
  CourierInvoiceRow,
  StagedCourierInvoiceRow,
} from "@/db/queries";
import { breakdownTotals, buildBolBreakdown } from "@/lib/courier-breakdown";
import type { CourierLineOption } from "@/lib/courier-match";
import { formatDate, formatILS, formatNumber } from "@/lib/format";
import { CourierAllocationsSheet } from "./courier-allocations-sheet";
import { CourierBolBreakdown } from "./courier-bol-breakdown";
import { CourierInvoiceFormSheet } from "./courier-invoice-form-sheet";
import { StagedCourierList } from "./staged-courier-list";
import { UploadCourierInvoiceButton } from "./upload-courier-invoice-button";

export function CourierView({
  invoices,
  allocations,
  staged,
  lines,
}: {
  invoices: CourierInvoiceRow[];
  allocations: CourierAllocationRow[];
  staged: StagedCourierInvoiceRow[];
  lines: CourierLineOption[];
}) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CourierInvoiceRow | null>(null);
  const [allocating, setAllocating] = useState<CourierInvoiceRow | null>(null);
  const [deleting, setDeleting] = useState<CourierInvoiceRow | null>(null);
  // Per invoice (what we owe each courier) or per bill of lading (what each
  // shipment cost, item by item) — the second is how the couriers print it.
  const [view, setView] = useState<"invoices" | "bol">("invoices");
  const [, startTransition] = useTransition();

  const byInvoice = useMemo(() => {
    const map = new Map<number, CourierAllocationRow[]>();
    for (const row of allocations) {
      const list = map.get(row.invoiceId);
      if (list) list.push(row);
      else map.set(row.invoiceId, [row]);
    }
    return map;
  }, [allocations]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return invoices;
    return invoices.filter((inv) => {
      const own = [inv.courier, inv.invoiceNumber, inv.notes].some((v) =>
        v?.toLowerCase().includes(q),
      );
      if (own) return true;
      // Searching a tracking number or an order number should find the invoice
      // that paid for that shipment — that is how these documents get looked up.
      return (byInvoice.get(inv.id) ?? []).some((a) =>
        [a.bol, a.orderNumber, a.pn, a.customerName].some((v) => v?.toLowerCase().includes(q)),
      );
    });
  }, [invoices, search, byInvoice]);

  const breakdown = useMemo(() => {
    const lineInfo = new Map(
      lines.map((l) => [
        l.lineId,
        { lineId: l.lineId, orderNumber: l.orderNumber, customerName: l.customerName },
      ]),
    );
    const full = buildBolBreakdown(invoices, allocations, lineInfo);
    const q = search.trim().toLowerCase();
    if (!q) return full;
    // A waybill, an order number or a customer finds the shipment rows themselves,
    // and the footer adds up only what the search left on screen.
    const rows = full.rows.filter((row) =>
      [
        row.bol,
        row.courier,
        row.invoiceNumber,
        row.reference,
        row.description,
        ...row.lines.flatMap((l) => [l.orderNumber, l.customerName]),
      ].some((v) => v?.toLowerCase().includes(q)),
    );
    return { ...full, rows, ...breakdownTotals(rows) };
  }, [invoices, allocations, lines, search]);

  // Only shekel invoices are summed — a foreign total is never converted here.
  const totals = useMemo(() => {
    let ils = 0;
    let foreign = 0;
    let allocated = 0;
    const linesWithCost = new Set<number>();
    for (const inv of filtered) {
      const n = inv.amount === null ? null : parseFloat(inv.amount);
      if (n !== null && !Number.isNaN(n)) {
        if (inv.currency === "ILS") ils += n;
        else foreign++;
      }
      const total = inv.allocatedTotal === null ? 0 : parseFloat(inv.allocatedTotal);
      if (!Number.isNaN(total)) allocated += total;
      for (const a of byInvoice.get(inv.id) ?? []) linesWithCost.add(a.lineId);
    }
    return { ils, foreign, allocated, linesWithCost: linesWithCost.size };
  }, [filtered, byInvoice]);

  function openNew() {
    setEditing(null);
    setFormOpen(true);
  }

  function openEdit(invoice: CourierInvoiceRow) {
    setEditing(invoice);
    setFormOpen(true);
  }

  function confirmDelete() {
    if (!deleting) return;
    const invoice = deleting;
    setDeleting(null);
    startTransition(async () => {
      const result = await deleteCourierInvoice(invoice.id);
      if (result.ok) toast.success(result.message);
      else toast.error(result.error);
      router.refresh();
    });
  }

  const actions = (inv: CourierInvoiceRow) => (
    <div className="flex items-center justify-end gap-0.5">
      <RowAction label="עריכה" onClick={() => openEdit(inv)}>
        <Pencil />
      </RowAction>
      <RowAction label="שיוך לשורות" onClick={() => setAllocating(inv)}>
        <Split />
      </RowAction>
      <RowAction label="מחיקה" destructive onClick={() => setDeleting(inv)}>
        <Trash2 />
      </RowAction>
    </div>
  );

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        icon={Bike}
        title="חשבוניות בלדר"
        description="חשבוניות השילוח — כל חשבונית נכנסת למסד רק לאחר אישור, ובאישור נרשמת עלות המשלוח על השורות כדי שהרווח בסיכום החודשי יהיה נכון"
        actions={
          <Button onClick={openNew}>
            <Plus />
            חשבונית חדשה
          </Button>
        }
      >
        <StatGrid>
          <StatCard
            label="ממתינות לאישור"
            icon={Hourglass}
            tone={staged.length > 0 ? "warning" : "muted"}
            value={formatNumber(staged.length)}
            hint={staged.length > 0 ? "טרם נרשמו במסד" : "הכול מאושר"}
          />
          <StatCard
            label="חשבוניות מאושרות"
            icon={FileCheck2}
            tone="success"
            value={formatNumber(filtered.length)}
          />
          <StatCard
            label='סה"כ בשקלים'
            icon={Wallet}
            value={<bdi dir="ltr">{formatILS(totals.ils)}</bdi>}
            hint={
              totals.foreign === 0 ? undefined : (
                <span className="text-warning-foreground">
                  {totals.foreign === 1
                    ? "חשבונית אחת במטבע זר לא נכללה"
                    : `${totals.foreign} חשבוניות במטבע זר לא נכללו`}
                </span>
              )
            }
          />
          <StatCard
            label="עלות משלוח שנרשמה לשורות"
            icon={Truck}
            tone="info"
            value={<bdi dir="ltr">{formatILS(totals.allocated)}</bdi>}
            hint={`${totals.linesWithCost} שורות`}
          />
        </StatGrid>
      </PageHeader>

      <div className="flex flex-col gap-4">
        <UploadCourierInvoiceButton />
        <StagedCourierList items={staged} lines={lines} />
      </div>

      <section className="flex flex-col gap-4" aria-label="חשבוניות מאושרות">
        {/* Per invoice (what we owe each courier) or per bill of lading (what each
            shipment cost, item by item) — the second is how the couriers print it. */}
        <div className="flex flex-wrap items-center gap-3">
          <Tabs value={view} onValueChange={(v) => setView(v as "invoices" | "bol")}>
            <TabsList aria-label="תצוגה">
              <TabsTab value="invoices">
                <ReceiptText className="size-4" />
                לפי חשבונית
              </TabsTab>
              <TabsTab value="bol">
                <Truck className="size-4" />
                לפי שטר מטען
              </TabsTab>
            </TabsList>
          </Tabs>
          <InputGroup className="min-w-56 flex-1 sm:max-w-md">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              aria-label="חיפוש"
              placeholder="חיפוש בלדר / מספר חשבונית / שטר מטען / הזמנה..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </InputGroup>
          {search.trim() && (
            <span className="text-xs text-muted-foreground tabular-nums">
              {view === "bol"
                ? `${breakdown.rows.length} שטרי מטען`
                : `${filtered.length} מתוך ${invoices.length} חשבוניות`}
            </span>
          )}
        </div>

        {view === "bol" ? (
          <CourierBolBreakdown breakdown={breakdown} />
        ) : filtered.length === 0 ? (
          <Empty className="rounded-2xl border border-dashed">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                {invoices.length === 0 ? <ReceiptText /> : <Search />}
              </EmptyMedia>
              <EmptyTitle>
                {invoices.length === 0 ? "אין עדיין חשבוניות בלדר מאושרות" : "לא נמצאו תוצאות"}
              </EmptyTitle>
              <EmptyDescription>
                {invoices.length === 0
                  ? "אפשר להעלות PDF או להזין חשבונית ידנית."
                  : "לא נמצאו חשבוניות מתאימות לחיפוש."}
              </EmptyDescription>
            </EmptyHeader>
            <EmptyContent>
              {invoices.length === 0 ? (
                <Button variant="outline" onClick={openNew}>
                  <Plus />
                  חשבונית חדשה
                </Button>
              ) : (
                <Button variant="outline" onClick={() => setSearch("")}>
                  ניקוי החיפוש
                </Button>
              )}
            </EmptyContent>
          </Empty>
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden overflow-hidden rounded-2xl border bg-card shadow-xs/5 md:block">
              <Table className="tabular-nums">
                <TableHeader className="bg-muted/50">
                  <TableRow className="hover:bg-transparent">
                    <TableHead>בלדר</TableHead>
                    <TableHead>מס&apos; חשבונית</TableHead>
                    <TableHead>תאריך</TableHead>
                    <TableHead className="text-end">סכום</TableHead>
                    <TableHead>נרשם לשורות</TableHead>
                    <TableHead>מקור</TableHead>
                    <TableHead>מסמך</TableHead>
                    <TableHead className="w-28">
                      <span className="sr-only">פעולות</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((inv) => (
                    <TableRow key={inv.id} className="group/row">
                      <TableCell className="font-medium">
                        <span className="flex items-center gap-2.5">
                          <CourierAvatar name={inv.courier} />
                          {inv.courier}
                        </span>
                      </TableCell>
                      <TableCell dir="ltr" className="text-end font-mono text-[13px]">
                        {inv.invoiceNumber}
                      </TableCell>
                      <TableCell dir="ltr" className="text-end whitespace-nowrap text-muted-foreground">
                        {formatDate(inv.invoiceDate)}
                      </TableCell>
                      <TableCell dir="ltr" className="text-start whitespace-nowrap font-semibold">
                        <Amount invoice={inv} />
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <Allocated invoice={inv} />
                      </TableCell>
                      <TableCell>
                        <Source invoice={inv} />
                      </TableCell>
                      <TableCell>
                        <FileLink invoice={inv} />
                      </TableCell>
                      <TableCell>{actions(inv)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            {/* Mobile cards */}
            <div className="flex flex-col gap-2 md:hidden">
              {filtered.map((inv) => (
                <Card key={inv.id}>
                  <CardPanel className="flex flex-col gap-3 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2.5">
                        <CourierAvatar name={inv.courier} />
                        <span className="truncate font-medium">{inv.courier}</span>
                      </span>
                      <span className="text-sm font-semibold whitespace-nowrap tabular-nums" dir="ltr">
                        <Amount invoice={inv} />
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span dir="ltr" className="text-start font-mono">{inv.invoiceNumber}</span>
                      <span dir="ltr" className="text-start">{formatDate(inv.invoiceDate)}</span>
                      <span className="col-span-2">
                        <Allocated invoice={inv} />
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 border-t pt-2">
                      <div className="flex items-center gap-2">
                        <FileLink invoice={inv} />
                        <Source invoice={inv} />
                      </div>
                      {actions(inv)}
                    </div>
                  </CardPanel>
                </Card>
              ))}
            </div>
          </>
        )}
      </section>

      <CourierInvoiceFormSheet
        open={formOpen}
        invoice={editing}
        onClose={() => setFormOpen(false)}
      />

      <CourierAllocationsSheet
        invoice={allocating}
        allocations={allocating ? byInvoice.get(allocating.id) ?? [] : []}
        lines={lines}
        onClose={() => setAllocating(null)}
      />

      <AlertDialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>מחיקת חשבונית בלדר</AlertDialogTitle>
            <AlertDialogDescription>
              למחוק לצמיתות את חשבונית{" "}
              <bdi dir="ltr" className="font-medium">
                {deleting?.invoiceNumber}
              </bdi>{" "}
              מ-{deleting?.courier}? הקובץ המצורף יימחק, ועלות המשלוח שנרשמה
              {deleting && deleting.allocatedLines > 0 ? ` ל-${deleting.allocatedLines} שורות ` : " "}
              תוסר מהן — הרווח בסיכום החודשי יתעדכן בהתאם. פעולה זו אינה הפיכה.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>ביטול</AlertDialogClose>
            <AlertDialogClose render={<Button variant="destructive" />} onClick={confirmDelete}>
              <Trash2 />
              מחק
            </AlertDialogClose>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** An icon-only row action with its name in a tooltip (and for screen readers). */
function RowAction({
  label,
  destructive,
  onClick,
  children,
}: {
  label: string;
  destructive?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={label}
            onClick={onClick}
            className={
              destructive
                ? "text-muted-foreground hover:bg-destructive/8 hover:text-destructive-foreground"
                : "text-muted-foreground hover:text-foreground"
            }
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}

/** The courier's initial on a tinted tile — a quick visual anchor in a long list. */
function CourierAvatar({ name }: { name: string }) {
  return (
    <span
      aria-hidden
      className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/8 text-xs font-semibold text-primary uppercase dark:bg-primary/16"
    >
      {name.trim().charAt(0) || "?"}
    </span>
  );
}

/** ILS through formatILS; any other currency keeps its own code, unconverted. */
function Amount({ invoice }: { invoice: CourierInvoiceRow }) {
  if (invoice.amount === null) return <span className="text-muted-foreground">—</span>;
  if (invoice.currency === "ILS") return <>{formatILS(invoice.amount)}</>;
  return (
    <>
      {formatNumber(invoice.amount)} {invoice.currency}
    </>
  );
}

/** What reached the order lines — the number that actually moves the profit. */
function Allocated({ invoice }: { invoice: CourierInvoiceRow }) {
  if (invoice.allocatedLines === 0) {
    return <Badge variant="warning">לא שויך</Badge>;
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-sm">
      <span className="size-1.5 rounded-full bg-success" aria-hidden />
      <bdi dir="ltr" className="font-medium">{formatILS(invoice.allocatedTotal)}</bdi>
      <span className="text-xs text-muted-foreground">· {invoice.allocatedLines} שורות</span>
    </span>
  );
}

function Source({ invoice }: { invoice: CourierInvoiceRow }) {
  if (invoice.source === "extracted") {
    return (
      <Badge variant="info" className="font-normal">
        <Bot />
        חולץ מ-PDF
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className="font-normal">
      ידני
    </Badge>
  );
}

function FileLink({ invoice }: { invoice: CourierInvoiceRow }) {
  if (!invoice.hasFile) return <span className="text-muted-foreground">—</span>;
  return (
    <a
      href={`/api/courier-invoices/${invoice.id}/file`}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 rounded text-xs text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ExternalLink className="size-3.5 shrink-0" />
      <bdi dir="ltr" className="max-w-32 truncate">
        {invoice.fileName ?? "PDF"}
      </bdi>
    </a>
  );
}
