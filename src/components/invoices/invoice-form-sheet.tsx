"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { createSupplierInvoice, updateSupplierInvoice } from "@/app/actions/invoices";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetPanel,
  SheetPopup,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { SupplierInvoiceRow } from "@/db/queries";
import { formatDate } from "@/lib/format";

const NO_ORDER = "__none__";
const CURRENCIES = ["ILS", "USD", "EUR"];

export interface OrderOption {
  id: number;
  orderNumber: string;
  customerName: string;
  orderDate: string | null;
}

/**
 * One sheet for both "new invoice" and "edit invoice" — the fields are the same
 * and an extracted invoice is corrected through exactly the same form a manual
 * one is typed into.
 *
 * The form is a separate component mounted only while the sheet is open and
 * keyed by the invoice, so its state is initialized from the row rather than
 * synced to it by an effect.
 */
export function InvoiceFormSheet({
  open,
  invoice,
  orders,
  onClose,
}: {
  open: boolean;
  invoice: SupplierInvoiceRow | null;
  orders: OrderOption[];
  onClose: () => void;
}) {
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetPopup side="left" variant="inset" className="sm:max-w-lg">
        {open && (
          <InvoiceForm
            key={invoice?.id ?? "new"}
            invoice={invoice}
            orders={orders}
            onClose={onClose}
          />
        )}
      </SheetPopup>
    </Sheet>
  );
}

function InvoiceForm({
  invoice,
  orders,
  onClose,
}: {
  invoice: SupplierInvoiceRow | null;
  orders: OrderOption[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState<Record<string, string>>({
    supplier: invoice?.supplier ?? "",
    invoiceNumber: invoice?.invoiceNumber ?? "",
    invoiceDate: invoice?.invoiceDate ?? "",
    poNumber: invoice?.poNumber ?? "",
    amount: invoice?.amount ?? "",
    currency: invoice?.currency ?? "ILS",
    notes: invoice?.notes ?? "",
    orderId: invoice?.orderId ? String(invoice.orderId) : NO_ORDER,
  });

  function set(key: string, value: string) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function save() {
    const payload = {
      ...form,
      orderId: form.orderId === NO_ORDER ? null : Number(form.orderId),
    };
    startTransition(async () => {
      const result = invoice
        ? await updateSupplierInvoice({ ...payload, id: invoice.id })
        : await createSupplierInvoice(payload);
      if (result.ok) {
        toast.success(result.message);
        onClose();
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });
  }

  // Labels for the closed selects: Base UI shows the raw value unless it is
  // given the item list.
  const orderItems = [
    { value: NO_ORDER, label: "ללא הזמנה" },
    ...orders.map((o) => ({
      value: String(o.id),
      label: `${o.orderNumber} · ${o.customerName}${o.orderDate ? ` · ${formatDate(o.orderDate)}` : ""}`,
    })),
  ];

  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle>{invoice ? "עריכת חשבונית ספק" : "חשבונית ספק חדשה"}</SheetTitle>
        <SheetDescription>
          {invoice
            ? `${invoice.supplier} · ${invoice.invoiceNumber}`
            : "ספק ומספר חשבונית הם שדות חובה; את השאר אפשר להשלים אחר כך."}
        </SheetDescription>
      </SheetHeader>

      <SheetPanel className="pt-6!">
        <div className="grid grid-cols-2 gap-x-3 gap-y-4">
          <FormField label="ספק" full>
            <Input value={form.supplier ?? ""} onChange={(e) => set("supplier", e.target.value)} />
          </FormField>
          <FormField label="מספר חשבונית">
            <Input
              dir="ltr"
              value={form.invoiceNumber ?? ""}
              onChange={(e) => set("invoiceNumber", e.target.value)}
            />
          </FormField>
          <FormField label="תאריך חשבונית">
            <Input
              dir="ltr"
              type="date"
              value={form.invoiceDate ?? ""}
              onChange={(e) => set("invoiceDate", e.target.value)}
            />
          </FormField>
          <FormField label="סכום">
            <Input
              dir="ltr"
              inputMode="decimal"
              className="tabular-nums"
              value={form.amount ?? ""}
              onChange={(e) => set("amount", e.target.value)}
            />
          </FormField>
          <FormField label="מטבע">
            <Select value={form.currency ?? "ILS"} onValueChange={(v) => v && set("currency", v)}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {CURRENCIES.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </FormField>
          <FormField label="הזמנת רכש (PO)" full>
            <Input
              dir="ltr"
              value={form.poNumber ?? ""}
              onChange={(e) => set("poNumber", e.target.value)}
            />
          </FormField>
          <FormField label="הזמנה מקושרת" full>
            <Select
              items={orderItems}
              value={form.orderId ?? NO_ORDER}
              onValueChange={(v) => v && set("orderId", v)}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {orderItems.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </FormField>
          <FormField label="הערות" full>
            <Textarea
              rows={3}
              value={form.notes ?? ""}
              onChange={(e) => set("notes", e.target.value)}
            />
          </FormField>
        </div>
      </SheetPanel>

      <SheetFooter>
        <Button variant="ghost" onClick={onClose} disabled={pending}>
          ביטול
        </Button>
        <Button onClick={save} loading={pending} className="sm:min-w-28">
          שמור
        </Button>
      </SheetFooter>
    </>
  );
}

function FormField({
  label,
  children,
  full,
}: {
  label: string;
  children: React.ReactNode;
  full?: boolean;
}) {
  return (
    <Field className={full ? "col-span-2" : undefined}>
      <FieldLabel className="text-xs text-muted-foreground">{label}</FieldLabel>
      {children}
    </Field>
  );
}
