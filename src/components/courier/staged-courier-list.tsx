"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, CheckCircle2, ExternalLink, FileText, TriangleAlert, X } from "lucide-react";
import { toast } from "sonner";
import { approveCourierInvoice, rejectStagedCourierInvoice } from "@/app/actions/courier";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Card, CardFooter, CardHeader, CardPanel, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { StagedCourierInvoiceRow } from "@/db/queries";
import { allocationsFromShipments, type CourierLineOption } from "@/lib/courier-match";
import { formatDate } from "@/lib/format";
import type { CourierInvoiceDraft } from "@/lib/validation";
import { ShipmentAllocationTable } from "./shipment-allocation-table";

export const COURIER_CURRENCIES = ["ILS", "USD", "EUR"];

export function StagedCourierList({
  items,
  lines,
}: {
  items: StagedCourierInvoiceRow[];
  lines: CourierLineOption[];
}) {
  if (items.length === 0) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
        <CheckCircle2 className="size-4 shrink-0 text-success" />
        אין חשבוניות בלדר שממתינות לאישור.
      </div>
    );
  }
  return (
    <section className="flex flex-col gap-4" aria-labelledby="staged-courier-heading">
      <div className="flex items-center gap-2">
        <span className="relative flex size-2.5">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-warning opacity-60 motion-reduce:hidden" />
          <span className="relative inline-flex size-2.5 rounded-full bg-warning" />
        </span>
        <h2 id="staged-courier-heading" className="font-heading text-lg font-semibold">
          ממתינות לאישור
        </h2>
        <Badge variant="warning" size="lg" className="tabular-nums">
          {items.length}
        </Badge>
      </div>
      {items.map((item) => (
        <StagedCourierCard key={item.id} item={item} lines={lines} />
      ))}
    </section>
  );
}

/**
 * One pending courier invoice. Everything is editable — the extraction is a
 * proposal — and approving is the only way into the ledger: it writes the invoice
 * and the shipping cost of every line in the split together.
 */
function StagedCourierCard({
  item,
  lines,
}: {
  item: StagedCourierInvoiceRow;
  lines: CourierLineOption[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<CourierInvoiceDraft>(item.payload);
  const [rejecting, setRejecting] = useState(false);
  const [confirmEmpty, setConfirmEmpty] = useState(false);

  const allocations = allocationsFromShipments(draft.shipments);

  function set<K extends keyof CourierInvoiceDraft>(key: K, value: CourierInvoiceDraft[K]) {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }

  function approve() {
    startTransition(async () => {
      const result = await approveCourierInvoice(item.id, draft);
      if (result.ok) {
        toast.success(result.message);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });
  }

  function reject() {
    setRejecting(false);
    startTransition(async () => {
      const result = await rejectStagedCourierInvoice(item.id);
      if (result.ok) toast.success(result.message);
      else toast.error(result.error);
      router.refresh();
    });
  }

  return (
    <Card className="overflow-hidden ring-1 ring-warning/25">
      <div aria-hidden className="absolute inset-y-0 start-0 w-1 bg-warning/70" />
      <CardHeader className="border-b bg-muted/30 py-4">
        <CardTitle className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base">
          <span className="flex size-8 items-center justify-center rounded-lg bg-warning/12 text-warning-foreground">
            <FileText className="size-4" />
          </span>
          <span>{draft.courier || "בלדר לא מזוהה"}</span>
          <span className="font-normal text-muted-foreground">·</span>
          <bdi dir="ltr" className="font-mono text-sm">{draft.invoiceNumber || "—"}</bdi>
          {item.hasFile && (
            <Button
              variant="outline"
              size="xs"
              className="ms-auto font-normal"
              render={
                <a
                  href={`/api/courier-invoices/staged/${item.id}/file`}
                  target="_blank"
                  rel="noopener noreferrer"
                />
              }
            >
              <ExternalLink />
              צפה במסמך
            </Button>
          )}
        </CardTitle>
      </CardHeader>
      <CardPanel className="flex flex-col gap-5 pt-5">
        {draft.warnings.length > 0 && (
          <Alert variant="warning">
            <TriangleAlert />
            <AlertTitle>שימו לב לפני האישור</AlertTitle>
            <AlertDescription>
              <ul className="flex list-disc flex-col gap-0.5 ps-4">
                {draft.warnings.map((warning, i) => (
                  <li key={i}>{warning}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          <div className="flex flex-col gap-1.5">
            <Label className="text-xs font-medium text-muted-foreground">בלדר</Label>
            <Input value={draft.courier} onChange={(e) => set("courier", e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label className="text-xs font-medium text-muted-foreground">מספר חשבונית</Label>
            <Input
              dir="ltr"
              value={draft.invoiceNumber}
              onChange={(e) => set("invoiceNumber", e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label className="text-xs font-medium text-muted-foreground">תאריך חשבונית</Label>
            <Input
              dir="ltr"
              type="date"
              value={draft.invoiceDate ?? ""}
              onChange={(e) => set("invoiceDate", e.target.value || null)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label className="text-xs font-medium text-muted-foreground">סכום החשבונית</Label>
            <Input
              dir="ltr"
              className="tabular-nums"
              inputMode="decimal"
              value={draft.amount ?? ""}
              onChange={(e) => set("amount", e.target.value || null)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label className="text-xs font-medium text-muted-foreground">מטבע</Label>
            <Select value={draft.currency} onValueChange={(v) => v && set("currency", v)}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {COURIER_CURRENCIES.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <ShipmentAllocationTable
          shipments={draft.shipments}
          lines={lines}
          invoiceAmount={draft.amount}
          currency={draft.currency}
          onChange={(shipments) => set("shipments", shipments)}
        />

        <div className="flex flex-col gap-1.5">
          <Label className="text-xs font-medium text-muted-foreground">הערות</Label>
          <Textarea
            rows={2}
            value={draft.notes ?? ""}
            onChange={(e) => set("notes", e.target.value || null)}
          />
        </div>
      </CardPanel>
      <CardFooter className="flex flex-wrap items-center justify-between gap-3 border-t bg-muted/30 py-4">
        <span className="text-xs text-muted-foreground">
          נקלט: {formatDate(item.createdAt.toISOString().slice(0, 10))}
          {item.fileName && (
            <>
              {" · "}
              <bdi dir="ltr">{item.fileName}</bdi>
            </>
          )}
        </span>
        <div className="flex gap-2">
          <Button variant="destructive-outline" disabled={pending} onClick={() => setRejecting(true)}>
            <X />
            דחה
          </Button>
          <Button
            loading={pending}
            onClick={() => (allocations.length === 0 ? setConfirmEmpty(true) : approve())}
          >
            <Check />
            {allocations.length === 0
              ? "אשר והוסף למסד"
              : `אשר ורשום עלות ל-${allocations.length} שורות`}
          </Button>
        </div>
      </CardFooter>

      <AlertDialog open={rejecting} onOpenChange={setRejecting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>דחיית חשבונית בלדר</AlertDialogTitle>
            <AlertDialogDescription>
              לדחות ולמחוק את חשבונית <bdi dir="ltr">{draft.invoiceNumber}</bdi> מ-{draft.courier}?
              המסמך המצורף יימחק גם הוא, ולא תירשם עלות משלוח. הפעולה אינה הפיכה.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>ביטול</AlertDialogClose>
            <AlertDialogClose render={<Button variant="destructive" />} onClick={reject}>
              דחה ומחק
            </AlertDialogClose>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmEmpty} onOpenChange={setConfirmEmpty}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>אישור בלי שיוך לשורות</AlertDialogTitle>
            <AlertDialogDescription>
              אף משלוח לא שויך לשורה עם סכום, ולכן החשבונית תישמר בלי לרשום עלות משלוח — הרווח
              בסיכום החודשי לא יתעדכן. אפשר לשייך עכשיו, או לאשר ולשייך אחר כך דרך עריכת השיוך.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>חזור לשיוך</AlertDialogClose>
            <AlertDialogClose
              render={<Button />}
              onClick={() => {
                setConfirmEmpty(false);
                approve();
              }}
            >
              אשר בלי שיוך
            </AlertDialogClose>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
