"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileText, ListOrdered, Plus, Save, ShieldAlert, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { createOrder } from "@/app/actions/orders";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import type { Customer } from "@/db/schema";
import { customerFromOrderNumber, isModOrderNumber } from "@/lib/validation";
import { formatILS } from "@/lib/format";
import { ConfirmDialog } from "./confirm-dialog";
import { CustomerCombobox } from "./customer-combobox";

interface LineDraft {
  pn: string;
  sku: string;
  qty: string;
  unitPrice: string;
  contractDueDate: string;
}

const emptyLine = (): LineDraft => ({ pn: "", sku: "", qty: "", unitPrice: "", contractDueDate: "" });

export function IntakeForm({ customers }: { customers: Customer[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [customerName, setCustomerName] = useState("");
  const [orderNumber, setOrderNumber] = useState("");
  const [orderDate, setOrderDate] = useState("");
  const [lines, setLines] = useState<LineDraft[]>([emptyLine()]);
  const [duplicatePrompt, setDuplicatePrompt] = useState<string | null>(null);

  const isMod = isModOrderNumber(orderNumber);
  const byPrefix = customerFromOrderNumber(orderNumber);

  /**
   * Typing an order number whose prefix names its customer fills the customer in.
   * The server enforces the rule anyway; doing it here means the form shows what
   * is about to be saved instead of quietly overriding it.
   */
  function onOrderNumberChange(value: string) {
    setOrderNumber(value);
    const forced = customerFromOrderNumber(value);
    if (forced) setCustomerName(forced);
  }

  function setLine(i: number, key: keyof LineDraft, value: string) {
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, [key]: value } : l)));
  }

  function submit(allowDuplicate: boolean) {
    startTransition(async () => {
      const result = await createOrder({
        customerName,
        customerNote: null,
        orderNumber,
        orderDate: orderDate || null,
        sourceFormat: isMod ? "mod" : "manual",
        sourceFile: null,
        lines: lines
          .filter((l) => l.pn.trim() || l.qty.trim())
          .map((l) => ({
            pn: l.pn || null,
            sku: l.sku || null,
            qty: l.qty || null,
            unitPrice: l.unitPrice || null,
            contractDueDate: l.contractDueDate || null,
            notes: null,
          })),
        allowDuplicate,
      });
      if (result.ok) {
        toast.success(result.message);
        setCustomerName("");
        setOrderNumber("");
        setOrderDate("");
        setLines([emptyLine()]);
        router.refresh();
      } else if (result.duplicate) {
        setDuplicatePrompt(result.error);
      } else {
        toast.error(result.error);
      }
    });
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!customerName.trim()) return toast.error("יש לבחור לקוח");
    if (!orderNumber.trim()) return toast.error("יש להזין מספר הזמנה");
    if (!lines.some((l) => l.pn.trim() || l.qty.trim())) return toast.error("נדרשת לפחות שורה אחת");
    submit(false);
  }

  // Display only: what the lines add up to as typed, so a misplaced decimal
  // point shows before the order is saved.
  const draftTotal = lines.reduce((sum, l) => {
    const qty = parseFloat(l.qty);
    const price = parseFloat(l.unitPrice);
    return Number.isFinite(qty) && Number.isFinite(price) ? sum + qty * price : sum;
  }, 0);
  const filledLines = lines.filter((l) => l.pn.trim() || l.qty.trim()).length;

  return (
    <Card>
      <CardHeader className="border-b">
        <CardTitle className="flex items-center gap-2 text-base">
          <FileText className="size-4 text-primary" />
          הזנה ידנית
        </CardTitle>
        <CardDescription>הזמנת לקוח שהגיעה שלא כ-PDF — פרטי ההזמנה ואז השורות.</CardDescription>
      </CardHeader>
      <form onSubmit={onSubmit}>
        <CardPanel className="flex flex-col gap-6 pt-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field>
              <FieldLabel>לקוח</FieldLabel>
              <CustomerCombobox
                customers={customers}
                value={customerName}
                onChange={setCustomerName}
              />
              {byPrefix && (
                <FieldDescription>הזמנה שמתחילה ב-966 — הלקוח הוא {byPrefix}.</FieldDescription>
              )}
            </Field>
            <Field>
              <FieldLabel htmlFor="orderNumber">מספר הזמנה</FieldLabel>
              <Input
                id="orderNumber"
                dir="ltr"
                value={orderNumber}
                onChange={(e) => onOrderNumberChange(e.target.value)}
                placeholder="0226P02556 / 4441537295"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="orderDate">תאריך הזמנה</FieldLabel>
              <Input
                id="orderDate"
                dir="ltr"
                type="date"
                value={orderDate}
                onChange={(e) => setOrderDate(e.target.value)}
              />
            </Field>
          </div>

          {isMod && (
            <Alert variant="warning">
              <ShieldAlert />
              <AlertDescription>
                הזמנת משהב&quot;ט — הלקוח הוא מספר קבוצת הרכש (למשל 134), לא &quot;משרד
                הביטחון&quot;.
              </AlertDescription>
            </Alert>
          )}

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-medium">
                <ListOrdered className="size-4 text-muted-foreground" />
                שורות ההזמנה
                <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground tabular-nums">
                  {lines.length}
                </span>
              </h3>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setLines((prev) => [...prev, emptyLine()])}
              >
                <Plus />
                הוסף שורה
              </Button>
            </div>
            <div className="overflow-hidden rounded-xl border">
              <Table>
                <TableHeader className="bg-muted/50">
                  <TableRow>
                    <TableHead className="w-8 text-center">#</TableHead>
                    <TableHead>P/N</TableHead>
                    <TableHead>מק&quot;ט (SKU)</TableHead>
                    <TableHead className="w-24">כמות</TableHead>
                    <TableHead className="w-32">מחיר ליח&apos; (₪)</TableHead>
                    <TableHead className="w-40">תאריך אספקה חוזי</TableHead>
                    <TableHead className="w-10" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lines.map((line, i) => (
                    <TableRow key={i} className="hover:bg-transparent">
                      <TableCell className="text-center text-xs text-muted-foreground tabular-nums">{i + 1}</TableCell>
                      <TableCell className="p-1.5">
                        <Input dir="ltr" size="sm" className="font-mono" aria-label={`P/N שורה ${i + 1}`} value={line.pn} onChange={(e) => setLine(i, "pn", e.target.value)} />
                      </TableCell>
                      <TableCell className="p-1.5">
                        <Input dir="ltr" size="sm" aria-label={`מק"ט שורה ${i + 1}`} value={line.sku} onChange={(e) => setLine(i, "sku", e.target.value)} />
                      </TableCell>
                      <TableCell className="p-1.5">
                        <Input dir="ltr" size="sm" className="tabular-nums" inputMode="decimal" aria-label={`כמות שורה ${i + 1}`} value={line.qty} onChange={(e) => setLine(i, "qty", e.target.value)} />
                      </TableCell>
                      <TableCell className="p-1.5">
                        <Input dir="ltr" size="sm" className="tabular-nums" inputMode="decimal" aria-label={`מחיר שורה ${i + 1}`} value={line.unitPrice} onChange={(e) => setLine(i, "unitPrice", e.target.value)} />
                      </TableCell>
                      <TableCell className="p-1.5">
                        <Input dir="ltr" size="sm" type="date" aria-label={`אספקה חוזית שורה ${i + 1}`} value={line.contractDueDate} onChange={(e) => setLine(i, "contractDueDate", e.target.value)} />
                      </TableCell>
                      <TableCell className="p-1.5">
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                className="text-muted-foreground hover:text-destructive"
                                aria-label="הסר שורה"
                                onClick={() => setLines((prev) => prev.filter((_, idx) => idx !== i))}
                                disabled={lines.length === 1}
                              />
                            }
                          >
                            <Trash2 />
                          </TooltipTrigger>
                          <TooltipPopup>הסר שורה</TooltipPopup>
                        </Tooltip>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        </CardPanel>
        <CardFooter className="flex-wrap justify-between gap-3 border-t bg-muted/40 py-4 in-[[data-slot=card]:has(>[data-slot=card-panel])]:pt-4">
          <p className="text-sm text-muted-foreground">
            <span className="tabular-nums">{filledLines}</span> שורות · סה&quot;כ{" "}
            <span className="font-medium text-foreground tabular-nums" dir="ltr">
              {formatILS(draftTotal)}
            </span>
          </p>
          <Button type="submit" loading={pending}>
            <Save />
            הוסף למעקב
          </Button>
        </CardFooter>
      </form>

      <ConfirmDialog
        open={!!duplicatePrompt}
        onOpenChange={(open) => !open && setDuplicatePrompt(null)}
        title="הזמנה כפולה"
        description={<>{duplicatePrompt} — להוסיף בכל זאת?</>}
        confirmLabel="הוסף בכל זאת"
        onConfirm={() => {
          setDuplicatePrompt(null);
          submit(true);
        }}
      />
    </Card>
  );
}
