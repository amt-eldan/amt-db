"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { updateLineFields } from "@/app/actions/orders";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { LineRow } from "@/db/queries";
import { CURRENCY_LABELS, CURRENCY_SYMBOLS, FOREIGN_CURRENCIES } from "@/lib/currency";
import { formatDate } from "@/lib/format";
import { comparePurchaseOrder, poPriceLabel, type ReferenceRates } from "@/lib/po-compare";
import { isProvisionalPrice, priceDocLabel } from "@/lib/purchase-price";
import { MANUAL_STATUSES } from "@/lib/status";

const AUTO = "__auto__";

/** Every field the sheet edits, as the strings its inputs hold. */
function formFrom(line: LineRow): Record<string, string> {
  return {
    qty: line.qty ?? "",
    qtySupplied: line.qtySupplied ?? "",
    unitPrice: line.unitPrice ?? "",
    poNumber: line.poNumber ?? "",
    supplier: line.supplier ?? "",
    buyPrice: line.buyPrice ?? "",
    buyPriceForeign: line.buyPriceForeign ?? "",
    buyCurrency: line.buyCurrency ?? "USD",
    shippingCost: line.shippingCost ?? "",
    contractDueDate: line.contractDueDate ?? "",
    deliveredAt: line.deliveredAt ?? "",
    deliveryUpdate: line.deliveryUpdate ?? "",
    paymentMethod: line.paymentMethod ?? "",
    bol: line.bol ?? "",
    carrier: line.carrier ?? "",
    notes: line.notes ?? "",
    manualStatus: line.manualStatus ?? AUTO,
  };
}

/**
 * Shared line editor for the open-orders list and the monthly ledger. It saves
 * every manual field at once, so `line` must be a full row — a field missing
 * from it is written back as empty.
 */
export function LineEditSheet({
  line,
  onClose,
  referenceRates,
}: {
  line: LineRow | null;
  onClose: () => void;
  /** Latest rate per currency, when the caller has them — see lib/po-compare. */
  referenceRates?: ReferenceRates;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState<Record<string, string>>({});

  // Reset the draft when a different line is opened, during render rather than in
  // an effect: an effect would paint the previous line's values for one frame,
  // which on this sheet means briefly showing another order's numbers.
  const [editedLineId, setEditedLineId] = useState<number | null>(null);
  if (line && line.lineId !== editedLineId) {
    setEditedLineId(line.lineId);
    setForm(formFrom(line));
  }

  function set(key: string, value: string) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function save() {
    if (!line) return;
    startTransition(async () => {
      const result = await updateLineFields({
        lineId: line.lineId,
        ...form,
        manualStatus: form.manualStatus === AUTO ? null : form.manualStatus,
      });
      if (result.ok) {
        toast.success(result.message);
        onClose();
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });
  }

  return (
    <Sheet open={!!line} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="left" className="w-full sm:max-w-md overflow-y-auto">
        <SheetHeader>
          <SheetTitle>עריכת שורה</SheetTitle>
          <SheetDescription dir="ltr" className="text-end">
            {line?.customerName} · {line?.orderNumber} · {line?.pn}
          </SheetDescription>
        </SheetHeader>

        <div className="grid grid-cols-2 gap-3 px-4 pb-4">
          <Field label="כמות מוזמנת">
            <Input dir="ltr" inputMode="decimal" value={form.qty ?? ""} onChange={(e) => set("qty", e.target.value)} />
          </Field>
          <Field label="כמות מסופקת">
            <Input dir="ltr" inputMode="decimal" value={form.qtySupplied ?? ""} onChange={(e) => set("qtySupplied", e.target.value)} />
          </Field>
          <Field label="מחיר מכירה ליח' (₪)">
            <Input dir="ltr" inputMode="decimal" value={form.unitPrice ?? ""} onChange={(e) => set("unitPrice", e.target.value)} />
          </Field>
          <Field label="הזמנת רכש (PO)">
            <Input dir="ltr" value={form.poNumber ?? ""} onChange={(e) => set("poNumber", e.target.value)} />
          </Field>
          <Field label="ספק">
            <Input value={form.supplier ?? ""} onChange={(e) => set("supplier", e.target.value)} />
          </Field>
          <Field label="מחיר קנייה ליח' (₪)">
            <Input dir="ltr" inputMode="decimal" value={form.buyPrice ?? ""} onChange={(e) => set("buyPrice", e.target.value)} />
            {line?.fxRate && (
              <p className="text-xs text-muted-foreground">
                הומר משער {line.fxRate}
                {line.fxRateDate && ` מתאריך ${formatDate(line.fxRateDate)}`}. עריכה ידנית כאן
                עוצרת עדכון והמרה אוטומטיים; מחיקת הערך מחזירה אותם.
              </p>
            )}
            {line?.priceDocType && (
              <p className="text-xs text-muted-foreground">
                לפי {priceDocLabel(line.priceDocType)}
                {line.priceDocDate && ` מתאריך ${formatDate(line.priceDocDate)}`}
                {isProvisionalPrice(line) && " · זמני עד לקבלת חשבונית"}
              </p>
            )}
          </Field>
          <Field label="מחיר קנייה ליח' (מטבע זר)">
            <div className="flex gap-1.5">
              <Input
                dir="ltr"
                inputMode="decimal"
                className="flex-1 min-w-0"
                value={form.buyPriceForeign ?? ""}
                onChange={(e) => set("buyPriceForeign", e.target.value)}
              />
              <Select value={form.buyCurrency ?? "USD"} onValueChange={(v) => set("buyCurrency", v)}>
                <SelectTrigger className="w-20 shrink-0" aria-label="מטבע">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FOREIGN_CURRENCIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {CURRENCY_SYMBOLS[c]} {CURRENCY_LABELS[c]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </Field>
          {line && <PurchaseOrderFigures line={line} referenceRates={referenceRates} />}
          <Field label="עלות משלוח (₪)">
            <Input dir="ltr" inputMode="decimal" value={form.shippingCost ?? ""} onChange={(e) => set("shippingCost", e.target.value)} />
          </Field>
          <Field label="תאריך אספקה חוזי">
            <Input dir="ltr" type="date" value={form.contractDueDate ?? ""} onChange={(e) => set("contractDueDate", e.target.value)} />
          </Field>
          <Field label="תאריך מסירה בפועל">
            <Input dir="ltr" type="date" value={form.deliveredAt ?? ""} onChange={(e) => set("deliveredAt", e.target.value)} />
          </Field>
          <Field label="שיטת תשלום">
            <Input value={form.paymentMethod ?? ""} onChange={(e) => set("paymentMethod", e.target.value)} />
          </Field>
          <Field label="שטר מטען (BOL)">
            <Input dir="ltr" value={form.bol ?? ""} onChange={(e) => set("bol", e.target.value)} />
            {line?.bol?.trim() && (
              <p className="text-xs text-muted-foreground">
                שינוי כאן מחליף את המספר. למשלוח נוסף: &quot;הוסף שטר&quot; במסך ההזמנות.
              </p>
            )}
          </Field>
          <Field label="חברת הובלה">
            <Input value={form.carrier ?? ""} onChange={(e) => set("carrier", e.target.value)} />
          </Field>
          {line?.bolSource === "auto" && (
            <p className="col-span-2 -mt-1 text-xs text-muted-foreground">
              שטר המטען מולא אוטומטית על ידי מעקב המשלוחים
              {line.bolConfidence && ` (ודאות ${line.bolConfidence})`}. שמירה כאן מסמנת אותו כמאומת.
            </p>
          )}
          <Field label="עדכון אספקה" full>
            <Textarea rows={2} value={form.deliveryUpdate ?? ""} onChange={(e) => set("deliveryUpdate", e.target.value)} />
          </Field>
          <Field label="הערות" full>
            <Textarea rows={2} value={form.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
          </Field>
          <Field label="סטטוס ידני" full>
            <Select value={form.manualStatus ?? AUTO} onValueChange={(v) => set("manualStatus", v)}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={AUTO}>אוטומטי (לפי הנתונים)</SelectItem>
                {MANUAL_STATUSES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>

        <SheetFooter className="flex-row gap-2">
          <Button onClick={save} disabled={pending} className="flex-1">
            {pending ? "שומר..." : "שמור"}
          </Button>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            ביטול
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

function Field({
  label,
  children,
  full,
}: {
  label: string;
  children: React.ReactNode;
  full?: boolean;
}) {
  return (
    <div className={full ? "col-span-2 flex flex-col gap-1.5" : "flex flex-col gap-1.5"}>
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}

/**
 * What our purchase order said for this line, read-only, next to the fields the
 * office types. The figures come from the uploaded document and are never edited
 * here — they are the yardstick, and a gap against them is the point of showing
 * them.
 */
function PurchaseOrderFigures({
  line,
  referenceRates,
}: {
  line: LineRow;
  referenceRates?: ReferenceRates;
}) {
  if (line.poUnitCost === null && line.poQty === null) return null;
  const cmp = comparePurchaseOrder(line, referenceRates);
  return (
    <div className="col-span-2 rounded-md border bg-muted/40 px-3 py-2 text-xs flex flex-col gap-1">
      <span className="font-medium">לפי הזמנת הרכש {line.poNumber ? <bdi dir="ltr">{line.poNumber}</bdi> : null}</span>
      <span className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
        <span>
          כמות: <bdi dir="ltr">{line.poQty ?? "—"}</bdi>
          {cmp.qty.check === "mismatch" && (
            <span className="text-amber-700 dark:text-amber-500"> · בשורה {line.qty}</span>
          )}
        </span>
        <span>
          מחיר ליח&apos;: <bdi dir="ltr">{poPriceLabel(cmp.price.po, cmp.price.poCurrency)}</bdi>
          {cmp.price.check === "mismatch" && (
            <span className="text-amber-700 dark:text-amber-500">
              {" "}· הוזן <bdi dir="ltr">{poPriceLabel(cmp.price.entered, cmp.price.enteredCurrency)}</bdi>
            </span>
          )}
          {cmp.price.check === "incomparable" && <span> · אין שער להשוואה</span>}
        </span>
      </span>
    </div>
  );
}
