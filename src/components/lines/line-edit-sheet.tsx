"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Bot, FileText, Package, ShoppingCart, Tag, Truck } from "lucide-react";
import { toast } from "sonner";
import { updateLineFields } from "@/app/actions/orders";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetClose,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetPanel,
  SheetPopup,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { LineRow } from "@/db/queries";
import { CURRENCY_LABELS, CURRENCY_SYMBOLS, FOREIGN_CURRENCIES } from "@/lib/currency";
import { formatDate } from "@/lib/format";
import { comparePurchaseOrder, poPriceLabel, type ReferenceRates } from "@/lib/po-compare";
import { MANUAL_STATUSES } from "@/lib/status";
import { cn } from "@/lib/utils";

const AUTO = "__auto__";

const CURRENCY_ITEMS = FOREIGN_CURRENCIES.map((c) => ({
  value: c,
  label: `${CURRENCY_SYMBOLS[c]} ${CURRENCY_LABELS[c]}`,
}));

const STATUS_ITEMS = [
  { value: AUTO, label: "אוטומטי (לפי הנתונים)" },
  ...MANUAL_STATUSES.map((s) => ({ value: s, label: s })),
];

/** Every field the sheet edits, as the strings its inputs hold. */
function formFrom(line: LineRow): Record<string, string> {
  return {
    qty: line.qty ?? "",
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

  /** A plain text input bound to one form key. */
  const text = (key: string, opts: { ltr?: boolean; type?: string; decimal?: boolean } = {}) => (
    <Input
      dir={opts.ltr ? "ltr" : undefined}
      type={opts.type}
      inputMode={opts.decimal ? "decimal" : undefined}
      className={cn(opts.ltr && "tabular-nums")}
      value={form[key] ?? ""}
      onChange={(e) => set(key, e.target.value)}
    />
  );

  /** A shekel amount: the ₪ sits inside the field instead of in every label. */
  const shekel = (key: string) => (
    <InputGroup>
      <InputGroupInput
        dir="ltr"
        inputMode="decimal"
        className="tabular-nums"
        value={form[key] ?? ""}
        onChange={(e) => set(key, e.target.value)}
      />
      <InputGroupAddon align="inline-end">
        <InputGroupText>₪</InputGroupText>
      </InputGroupAddon>
    </InputGroup>
  );

  return (
    <Sheet open={!!line} onOpenChange={(open) => !open && onClose()}>
      {/* side="right" is the inline end: in this RTL app the sheet opens on the
          left, across from the navigation. */}
      <SheetPopup side="right" className="max-w-lg">
        <SheetHeader className="gap-3 border-b pb-4">
          <div className="flex items-center gap-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/8 text-primary dark:bg-primary/16">
              <Package className="size-5" />
            </span>
            <div className="min-w-0">
              <SheetTitle>עריכת שורה</SheetTitle>
              <SheetDescription className="mt-1 truncate">{line?.customerName}</SheetDescription>
            </div>
          </div>
          {line && (
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline" dir="ltr" className="tabular-nums">
                #{line.orderNumber}
              </Badge>
              {line.pn && (
                <Badge variant="secondary" dir="ltr">
                  {line.pn}
                </Badge>
              )}
              {!line.isOpen && <Badge variant="warning">בארכיון</Badge>}
            </div>
          )}
        </SheetHeader>

        <SheetPanel className="flex flex-col gap-6">
          <Section icon={Tag} title="מכירה">
            <F label="כמות">{text("qty", { ltr: true, decimal: true })}</F>
            <F label="מחיר מכירה ליח'">{shekel("unitPrice")}</F>
          </Section>

          <Section icon={ShoppingCart} title="רכש">
            <F label="הזמנת רכש (PO)">{text("poNumber", { ltr: true })}</F>
            <F label="ספק">{text("supplier")}</F>
            <F
              label="מחיר קנייה ליח'"
              description={
                line?.fxRate ? (
                  <>
                    הומר משער <bdi dir="ltr">{line.fxRate}</bdi>
                    {line.fxRateDate && ` מתאריך ${formatDate(line.fxRateDate)}`}. עריכה ידנית כאן
                    עוצרת המרה אוטומטית עתידית.
                  </>
                ) : undefined
              }
            >
              {shekel("buyPrice")}
            </F>
            <F label="מחיר קנייה ליח' (מטבע זר)">
              <div className="flex w-full gap-1.5">
                <Input
                  dir="ltr"
                  inputMode="decimal"
                  className="min-w-0 flex-1 tabular-nums"
                  value={form.buyPriceForeign ?? ""}
                  onChange={(e) => set("buyPriceForeign", e.target.value)}
                />
                <Select
                  items={CURRENCY_ITEMS}
                  value={form.buyCurrency ?? "USD"}
                  onValueChange={(v) => v && set("buyCurrency", v)}
                >
                  <SelectTrigger className="w-24 shrink-0" aria-label="מטבע">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    {CURRENCY_ITEMS.map((c) => (
                      <SelectItem key={c.value} value={c.value}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            </F>
            {line && <PurchaseOrderFigures line={line} referenceRates={referenceRates} />}
            <F label="שיטת תשלום" full>
              {text("paymentMethod")}
            </F>
          </Section>

          <Section icon={Truck} title="משלוח ואספקה">
            <F label="שטר מטען (BOL)">{text("bol", { ltr: true })}</F>
            <F label="חברת הובלה">{text("carrier")}</F>
            {line?.bolSource === "auto" && (
              <p className="col-span-2 -mt-1 flex items-start gap-1.5 rounded-lg bg-info/8 px-3 py-2 text-xs text-info-foreground">
                <Bot className="mt-px size-3.5 shrink-0" />
                <span>
                  שטר המטען מולא אוטומטית על ידי מעקב המשלוחים
                  {line.bolConfidence && ` (ודאות ${line.bolConfidence})`}. שמירה כאן מסמנת אותו כמאומת.
                </span>
              </p>
            )}
            <F label="עלות משלוח">{shekel("shippingCost")}</F>
            <F label="תאריך אספקה חוזי">{text("contractDueDate", { ltr: true, type: "date" })}</F>
            <F label="תאריך מסירה בפועל">{text("deliveredAt", { ltr: true, type: "date" })}</F>
            <F label="עדכון אספקה" full>
              <Textarea
                rows={2}
                value={form.deliveryUpdate ?? ""}
                onChange={(e) => set("deliveryUpdate", e.target.value)}
              />
            </F>
          </Section>

          <Section icon={FileText} title="סטטוס והערות">
            <F label="סטטוס ידני" full>
              <Select
                items={STATUS_ITEMS}
                value={form.manualStatus ?? AUTO}
                onValueChange={(v) => v && set("manualStatus", v)}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  {STATUS_ITEMS.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </F>
            <F label="הערות" full>
              <Textarea rows={3} value={form.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
            </F>
          </Section>
        </SheetPanel>

        <SheetFooter>
          <SheetClose render={<Button variant="ghost" disabled={pending} />}>ביטול</SheetClose>
          <Button onClick={save} loading={pending} className="min-w-28">
            שמירת שינויים
          </Button>
        </SheetFooter>
      </SheetPopup>
    </Sheet>
  );
}

function Section({
  icon: Icon,
  title,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground">
        <Icon className="size-3.5" />
        {title}
        <span className="h-px flex-1 bg-border" />
      </h3>
      <div className="grid grid-cols-2 gap-x-3 gap-y-4">{children}</div>
    </section>
  );
}

function F({
  label,
  description,
  children,
  full,
}: {
  label: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  full?: boolean;
}) {
  return (
    <Field className={cn("min-w-0 gap-1.5", full && "col-span-2")}>
      <FieldLabel className="text-xs text-muted-foreground">{label}</FieldLabel>
      {children}
      {description && <FieldDescription>{description}</FieldDescription>}
    </Field>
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
    <div className="col-span-2 flex flex-col gap-1.5 rounded-xl border border-dashed bg-muted/40 px-3 py-2.5 text-xs">
      <span className="font-medium">
        לפי הזמנת הרכש {line.poNumber ? <bdi dir="ltr">{line.poNumber}</bdi> : null}
      </span>
      <span className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
        <span>
          כמות: <bdi dir="ltr" className="tabular-nums">{line.poQty ?? "—"}</bdi>
          {cmp.qty.check === "mismatch" && (
            <span className="text-warning-foreground"> · בשורה {line.qty}</span>
          )}
        </span>
        <span>
          מחיר ליח&apos;: <bdi dir="ltr" className="tabular-nums">{poPriceLabel(cmp.price.po, cmp.price.poCurrency)}</bdi>
          {cmp.price.check === "mismatch" && (
            <span className="text-warning-foreground">
              {" "}· הוזן <bdi dir="ltr">{poPriceLabel(cmp.price.entered, cmp.price.enteredCurrency)}</bdi>
            </span>
          )}
          {cmp.price.check === "incomparable" && <span> · אין שער להשוואה</span>}
        </span>
      </span>
    </div>
  );
}
