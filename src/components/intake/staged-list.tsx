"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, FileScan, Inbox, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { approveStaged, rejectStaged } from "@/app/actions/staged";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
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
import { formatDate } from "@/lib/format";
import { customerFromOrderNumber, type StagedPayload } from "@/lib/validation";
import { ConfirmDialog } from "./confirm-dialog";

export interface StagedItem {
  id: number;
  createdAt: Date;
  payload: StagedPayload;
  /** Things to double-check before approving — from the PDF extractor or the OCR pipeline. */
  warnings: string[];
}

/** A staged row whose payload no longer parses, so it cannot be shown as a card. */
export interface InvalidStagedItem {
  id: number;
  createdAt: Date;
  reason: string;
}

const FORMAT_LABELS: Record<string, string> = {
  standard: "רגיל",
  mod: 'משהב"ט',
  manual: "ידני",
};

export function StagedList({
  items,
  invalid = [],
}: {
  items: StagedItem[];
  invalid?: InvalidStagedItem[];
}) {
  if (items.length === 0 && invalid.length === 0) {
    return (
      <Empty className="rounded-2xl border border-dashed py-12">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Inbox />
          </EmptyMedia>
          <EmptyTitle>אין הזמנות שממתינות</EmptyTitle>
          <EmptyDescription>אין הזמנות סרוקות שממתינות לאישור.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {items.map((item) => (
        <StagedCard key={item.id} item={item} />
      ))}
      {invalid.length > 0 && <InvalidStagedCard items={invalid} />}
    </div>
  );
}

/**
 * Staged rows that cannot be rendered as a review card. Grouped into one block
 * rather than hidden: an unreadable row is still a real order sitting in the
 * database, and the only useful actions are "see that it exists" and "dismiss it".
 */
function InvalidStagedCard({ items }: { items: InvalidStagedItem[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function dismiss(id: number) {
    startTransition(async () => {
      const result = await rejectStaged(id);
      if (result.ok) toast.success(result.message);
      else toast.error(result.error);
      router.refresh();
    });
  }

  return (
    <Card className="border-destructive/30">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <AlertTriangle className="size-4 text-destructive" />
          הזמנות ממתינות שלא ניתן להציג
          <Badge variant="error">{items.length}</Badge>
        </CardTitle>
        <CardDescription>
          המבנה של הרשומות האלה לא מזוהה, ולכן אי אפשר לאשר אותן מכאן. יש לקלוט את ההזמנה ידנית
          ולמחוק את הרשומה.
        </CardDescription>
      </CardHeader>
      <CardPanel>
        <ul className="divide-y rounded-xl border">
          {items.map((item) => (
            <li key={item.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
              <span className="min-w-0">
                <span className="text-muted-foreground tabular-nums">#{item.id}</span> · נקלט{" "}
                <span className="tabular-nums">{formatDate(item.createdAt.toISOString().slice(0, 10))}</span>
                <span className="block truncate text-xs text-destructive-foreground">{item.reason}</span>
              </span>
              <Button
                variant="destructive-outline"
                size="sm"
                disabled={pending}
                onClick={() => dismiss(item.id)}
              >
                <Trash2 />
                מחק
              </Button>
            </li>
          ))}
        </ul>
      </CardPanel>
    </Card>
  );
}

function StagedCard({ item }: { item: StagedItem }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [payload, setPayload] = useState<StagedPayload>(item.payload);
  const [rejecting, setRejecting] = useState(false);
  const [duplicatePrompt, setDuplicatePrompt] = useState<string | null>(null);

  const customerFilled = payload.customer.trim() !== "";

  function setHeader<K extends keyof StagedPayload>(key: K, value: StagedPayload[K]) {
    setPayload((prev) => ({ ...prev, [key]: value }));
  }

  /** Correcting the order number re-applies the prefix rule (966… → 2470). */
  function setOrderNumber(value: string) {
    const forced = customerFromOrderNumber(value);
    setPayload((prev) => ({
      ...prev,
      orderNumber: value,
      customer: forced ?? prev.customer,
    }));
  }

  function setLine(i: number, key: string, value: string) {
    setPayload((prev) => ({
      ...prev,
      lines: prev.lines.map((l, idx) => (idx === i ? { ...l, [key]: value || null } : l)),
    }));
  }

  function approve(allowDuplicate: boolean) {
    startTransition(async () => {
      const result = await approveStaged(item.id, payload, allowDuplicate);
      if (result.ok) {
        toast.success(result.message);
        router.refresh();
      } else if (result.duplicate) {
        setDuplicatePrompt(result.error);
      } else {
        toast.error(result.error);
      }
    });
  }

  function reject() {
    setRejecting(false);
    startTransition(async () => {
      const result = await rejectStaged(item.id);
      if (result.ok) toast.success(result.message);
      else toast.error(result.error);
      router.refresh();
    });
  }

  return (
    <Card className="overflow-hidden">
      <CardHeader className="border-b bg-muted/30">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary/8 text-primary dark:bg-primary/16">
            <FileScan className="size-4" />
          </span>
          <bdi dir="ltr" className="font-mono">{payload.orderNumber}</bdi>
          <span className="font-normal text-muted-foreground">·</span>
          {payload.customer.trim() ? (
            <span>{payload.customer}</span>
          ) : (
            <span className="font-normal text-warning-foreground">לקוח לא זוהה</span>
          )}
          <Badge variant="outline">{FORMAT_LABELS[payload.sourceFormat] ?? payload.sourceFormat}</Badge>
          {payload.sourceFile && (
            <Badge variant="secondary" dir="ltr" className="max-w-48 truncate">
              {payload.sourceFile}
            </Badge>
          )}
        </CardTitle>
        <CardDescription>
          נקלט <span className="tabular-nums">{formatDate(item.createdAt.toISOString().slice(0, 10))}</span>{" "}
          · <span className="tabular-nums">{payload.lines.length}</span> שורות. אפשר לתקן כל שדה לפני האישור.
        </CardDescription>
      </CardHeader>
      <CardPanel className="flex flex-col gap-5 pt-5">
        {item.warnings.length > 0 && (
          <Alert variant="warning">
            <AlertTriangle />
            <AlertTitle>דורש בדיקה לפני אישור</AlertTitle>
            <AlertDescription>
              <ul className="list-disc space-y-0.5 ps-4">
                {item.warnings.map((warning, i) => (
                  <li key={i}>{warning}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field>
            <FieldLabel>לקוח</FieldLabel>
            <Input
              value={payload.customer}
              onChange={(e) => setHeader("customer", e.target.value)}
              placeholder="שם הלקוח המזמין"
              aria-invalid={!customerFilled}
            />
            {!customerFilled && (
              <FieldDescription className="text-warning-foreground">
                יש להזין את שם הלקוח שהוציא את ההזמנה (לא שם החברה שלנו) לפני אישור.
              </FieldDescription>
            )}
          </Field>
          <Field>
            <FieldLabel>מספר הזמנה</FieldLabel>
            <Input
              dir="ltr"
              value={payload.orderNumber}
              onChange={(e) => setOrderNumber(e.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel>תאריך הזמנה</FieldLabel>
            <Input
              dir="ltr"
              type="date"
              value={payload.orderDate ?? ""}
              onChange={(e) => setHeader("orderDate", e.target.value || null)}
            />
          </Field>
        </div>

        <div className="overflow-hidden rounded-xl border">
          <Table>
            <TableHeader className="bg-muted/50">
              <TableRow>
                <TableHead>P/N</TableHead>
                <TableHead>מק&quot;ט</TableHead>
                <TableHead className="w-20">כמות</TableHead>
                <TableHead className="w-28">מחיר ליח&apos;</TableHead>
                <TableHead className="w-36">אספקה חוזית</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {payload.lines.map((line, i) => (
                <TableRow key={i} className="hover:bg-transparent">
                  <TableCell className="p-1.5">
                    <Input dir="ltr" size="sm" className="font-mono" value={line.pn ?? ""} onChange={(e) => setLine(i, "pn", e.target.value)} />
                  </TableCell>
                  <TableCell className="p-1.5">
                    <Input dir="ltr" size="sm" value={line.sku ?? ""} onChange={(e) => setLine(i, "sku", e.target.value)} />
                  </TableCell>
                  <TableCell className="p-1.5">
                    <Input dir="ltr" size="sm" className="tabular-nums" inputMode="decimal" value={line.qty ?? ""} onChange={(e) => setLine(i, "qty", e.target.value)} />
                  </TableCell>
                  <TableCell className="p-1.5">
                    <Input dir="ltr" size="sm" className="tabular-nums" inputMode="decimal" value={line.unitPrice ?? ""} onChange={(e) => setLine(i, "unitPrice", e.target.value)} />
                  </TableCell>
                  <TableCell className="p-1.5">
                    <Input dir="ltr" size="sm" type="date" value={line.contractDueDate ?? ""} onChange={(e) => setLine(i, "contractDueDate", e.target.value)} />
                  </TableCell>
                  <TableCell className="p-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="text-muted-foreground hover:text-destructive"
                      aria-label="הסר שורה"
                      onClick={() =>
                        setPayload((prev) => ({
                          ...prev,
                          lines: prev.lines.filter((_, idx) => idx !== i),
                        }))
                      }
                      disabled={payload.lines.length === 1}
                    >
                      <Trash2 />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardPanel>
      <CardFooter className="justify-end gap-2 border-t bg-muted/40 py-3 in-[[data-slot=card]:has(>[data-slot=card-panel])]:pt-3">
        <Button variant="destructive-outline" disabled={pending} onClick={() => setRejecting(true)}>
          <X />
          דחה
        </Button>
        <Button
          loading={pending}
          disabled={pending || !customerFilled}
          onClick={() => approve(false)}
        >
          <Check />
          אשר והוסף למעקב
        </Button>
      </CardFooter>

      <ConfirmDialog
        open={rejecting}
        onOpenChange={setRejecting}
        title="דחיית הזמנה סרוקה"
        description={
          <>
            לדחות ולמחוק את הזמנה <bdi dir="ltr">{payload.orderNumber}</bdi> של{" "}
            {payload.customer}? הפעולה אינה הפיכה.
          </>
        }
        confirmLabel="דחה ומחק"
        destructive
        onConfirm={reject}
      />

      <ConfirmDialog
        open={!!duplicatePrompt}
        onOpenChange={(open) => !open && setDuplicatePrompt(null)}
        title="הזמנה כפולה"
        description={<>{duplicatePrompt} — לאשר בכל זאת?</>}
        confirmLabel="אשר בכל זאת"
        onConfirm={() => {
          setDuplicatePrompt(null);
          approve(true);
        }}
      />
    </Card>
  );
}
