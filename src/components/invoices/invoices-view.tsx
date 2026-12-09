"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Bot,
  Coins,
  ExternalLink,
  FileText,
  MoreHorizontal,
  Pencil,
  Plus,
  ReceiptText,
  Search,
  SearchX,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { deleteSupplierInvoice } from "@/app/actions/invoices";
import { ConfirmDialog } from "@/components/intake/confirm-dialog";
import { PageHeader } from "@/components/shell/page-header";
import { StatCard } from "@/components/shell/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardPanel } from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { SupplierInvoiceRow } from "@/db/queries";
import { formatDate, formatILS, formatNumber } from "@/lib/format";
import { InvoiceFormSheet, type OrderOption } from "./invoice-form-sheet";
import { UploadInvoiceButton } from "./upload-invoice-button";

export function InvoicesView({
  invoices,
  orders,
}: {
  invoices: SupplierInvoiceRow[];
  orders: OrderOption[];
}) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SupplierInvoiceRow | null>(null);
  const [deleting, setDeleting] = useState<SupplierInvoiceRow | null>(null);
  const [, startTransition] = useTransition();

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return invoices;
    return invoices.filter((inv) =>
      [
        inv.supplier,
        inv.invoiceNumber,
        inv.poNumber,
        inv.orderNumber,
        inv.customerName,
        inv.notes,
      ].some((v) => v?.toLowerCase().includes(q)),
    );
  }, [invoices, search]);

  // Only shekel invoices are summed — a foreign-currency total is never
  // converted here, exactly like the extraction refuses to convert.
  const totals = useMemo(() => {
    let ils = 0;
    let foreign = 0;
    for (const inv of filtered) {
      const n = inv.amount === null ? null : parseFloat(inv.amount);
      if (n === null || Number.isNaN(n)) continue;
      if (inv.currency === "ILS") ils += n;
      else foreign++;
    }
    return { ils, foreign };
  }, [filtered]);

  function openNew() {
    setEditing(null);
    setFormOpen(true);
  }

  function openEdit(invoice: SupplierInvoiceRow) {
    setEditing(invoice);
    setFormOpen(true);
  }

  function confirmDelete() {
    if (!deleting) return;
    const invoice = deleting;
    setDeleting(null);
    startTransition(async () => {
      const result = await deleteSupplierInvoice(invoice.id);
      if (result.ok) toast.success(result.message);
      else toast.error(result.error);
      router.refresh();
    });
  }

  const foreignNote =
    totals.foreign === 0
      ? undefined
      : totals.foreign === 1
        ? "חשבונית אחת במטבע זר לא נכללה"
        : `${totals.foreign} חשבוניות במטבע זר לא נכללו`;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        icon={ReceiptText}
        title="חשבוניות ספק"
        description="החשבוניות שהתקבלו מהספקים — המסמכים שמהם מגיע מחיר הקנייה"
        actions={
          <Button onClick={openNew}>
            <Plus />
            חשבונית חדשה
          </Button>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <StatCard
            label="חשבוניות"
            value={filtered.length}
            hint={search.trim() ? `מתוך ${invoices.length}` : undefined}
            icon={FileText}
          />
          <StatCard
            label='סה"כ בשקלים'
            value={<span dir="ltr">{formatILS(totals.ils)}</span>}
            hint={foreignNote && <span className="text-warning-foreground">{foreignNote}</span>}
            icon={Coins}
            tone="success"
          />
        </div>
      </PageHeader>

      <UploadInvoiceButton />

      <InputGroup className="max-w-xl">
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
        <InputGroupInput
          placeholder="חיפוש ספק / מספר חשבונית / הזמנת רכש / הזמנה..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="חיפוש חשבוניות"
        />
      </InputGroup>

      {filtered.length === 0 ? (
        <Empty className="rounded-2xl border border-dashed py-14">
          <EmptyHeader>
            <EmptyMedia variant="icon">{invoices.length === 0 ? <ReceiptText /> : <SearchX />}</EmptyMedia>
            <EmptyTitle>{invoices.length === 0 ? "אין עדיין חשבוניות" : "אין תוצאות"}</EmptyTitle>
            <EmptyDescription>
              {invoices.length === 0
                ? "אין עדיין חשבוניות ספק. אפשר להעלות PDF או להזין חשבונית ידנית."
                : "לא נמצאו חשבוניות מתאימות לחיפוש."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          {/* Desktop table — capped height so the header can stick while the
              rows scroll under it. */}
          <div className="hidden overflow-hidden rounded-2xl border bg-card shadow-xs/5 md:block">
            <div className="scrollbar-thin max-h-[70vh] overflow-auto">
              <Table>
                <TableHeader className="sticky top-0 z-10 bg-muted/80 backdrop-blur-sm shadow-[0_1px_0_var(--border)] [&_tr]:border-0">
                  <TableRow className="hover:bg-transparent">
                    <TableHead>ספק</TableHead>
                    <TableHead>מס&apos; חשבונית</TableHead>
                    <TableHead>תאריך</TableHead>
                    <TableHead className="text-end">סכום</TableHead>
                    <TableHead>הזמנת רכש</TableHead>
                    <TableHead>הזמנה</TableHead>
                    <TableHead>מקור</TableHead>
                    <TableHead>מסמך</TableHead>
                    <TableHead className="w-12">
                      <span className="sr-only">פעולות</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((inv) => (
                    <TableRow key={inv.id} className="group/row">
                      <TableCell className="font-medium">{inv.supplier}</TableCell>
                      <TableCell dir="ltr" className="text-end font-mono text-xs">{inv.invoiceNumber}</TableCell>
                      <TableCell dir="ltr" className="text-end whitespace-nowrap tabular-nums text-muted-foreground">
                        {formatDate(inv.invoiceDate)}
                      </TableCell>
                      <TableCell dir="ltr" className="text-start whitespace-nowrap font-medium tabular-nums">
                        <Amount invoice={inv} />
                      </TableCell>
                      <TableCell dir="ltr" className="text-end font-mono text-xs">{inv.poNumber ?? "—"}</TableCell>
                      <TableCell dir="ltr" className="text-end">
                        <span className="font-mono text-xs">{inv.orderNumber ?? "—"}</span>
                        {inv.customerName && (
                          <span className="block pt-1 text-xs text-muted-foreground" dir="rtl">
                            {inv.customerName}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Source invoice={inv} />
                      </TableCell>
                      <TableCell>
                        <FileLink invoice={inv} />
                      </TableCell>
                      <TableCell>
                        <RowActions onEdit={() => openEdit(inv)} onDelete={() => setDeleting(inv)} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>

          {/* Mobile cards */}
          <div className="flex flex-col gap-2 md:hidden">
            {filtered.map((inv) => (
              <Card key={inv.id}>
                <CardPanel className="flex flex-col gap-2 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{inv.supplier}</p>
                      <p className="font-mono text-xs text-muted-foreground" dir="ltr">
                        {inv.invoiceNumber}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="whitespace-nowrap font-semibold tabular-nums" dir="ltr">
                        <Amount invoice={inv} />
                      </span>
                      <RowActions onEdit={() => openEdit(inv)} onDelete={() => setDeleting(inv)} />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span dir="ltr" className="text-start tabular-nums">{formatDate(inv.invoiceDate)}</span>
                    {inv.poNumber && (
                      <span>רכש: <bdi dir="ltr">{inv.poNumber}</bdi></span>
                    )}
                    {inv.orderNumber && (
                      <span>הזמנה: <bdi dir="ltr">{inv.orderNumber}</bdi></span>
                    )}
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t pt-2">
                    <Source invoice={inv} />
                    <FileLink invoice={inv} />
                  </div>
                </CardPanel>
              </Card>
            ))}
          </div>
        </>
      )}

      <InvoiceFormSheet
        open={formOpen}
        invoice={editing}
        orders={orders}
        onClose={() => setFormOpen(false)}
      />

      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="מחיקת חשבונית"
        description={
          <>
            למחוק לצמיתות את חשבונית{" "}
            <bdi dir="ltr" className="font-medium">
              {deleting?.invoiceNumber}
            </bdi>{" "}
            מהספק {deleting?.supplier}? הקובץ המצורף יימחק גם הוא. פעולה זו אינה הפיכה.
          </>
        }
        confirmLabel="מחק"
        destructive
        onConfirm={confirmDelete}
      />
    </div>
  );
}

function RowActions({ onEdit, onDelete }: { onEdit: () => void; onDelete: () => void }) {
  return (
    <Menu>
      <MenuTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label="פעולות" className="text-muted-foreground" />}
      >
        <MoreHorizontal />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={onEdit}>
          <Pencil />
          עריכה
        </MenuItem>
        <MenuSeparator />
        <MenuItem variant="destructive" onClick={onDelete}>
          <Trash2 />
          מחיקה
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

/** ILS through formatILS; any other currency keeps its own code, unconverted. */
function Amount({ invoice }: { invoice: SupplierInvoiceRow }) {
  if (invoice.amount === null) return <span className="text-muted-foreground">—</span>;
  if (invoice.currency === "ILS") return <>{formatILS(invoice.amount)}</>;
  return (
    <>
      {formatNumber(invoice.amount)} {invoice.currency}
    </>
  );
}

function Source({ invoice }: { invoice: SupplierInvoiceRow }) {
  if (invoice.source === "extracted") {
    return (
      <Badge variant="info">
        <Bot />
        חולץ מ-PDF
      </Badge>
    );
  }
  return <Badge variant="outline">ידני</Badge>;
}

function FileLink({ invoice }: { invoice: SupplierInvoiceRow }) {
  if (!invoice.hasFile) return <span className="text-muted-foreground">—</span>;
  return (
    <a
      href={`/api/invoices/${invoice.id}/file`}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-primary hover:bg-primary/8 hover:underline underline-offset-4"
    >
      <ExternalLink className="size-3.5 shrink-0" />
      <bdi dir="ltr" className="max-w-32 truncate">
        {invoice.fileName ?? "PDF"}
      </bdi>
    </a>
  );
}
