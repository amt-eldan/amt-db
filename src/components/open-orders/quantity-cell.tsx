"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";
import { toast } from "sonner";
import { setLineQuantities } from "@/app/actions/orders";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { LineRow } from "@/db/queries";
import { formatNumber } from "@/lib/format";
import { missingQty } from "@/lib/supplied-qty";

/** Supplied out of ordered, and what is still missing. Click to update either. */
export function QuantityCell({ line }: { line: LineRow }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState("");
  const [supplied, setSupplied] = useState("");
  const [pending, startTransition] = useTransition();
  const missing = missingQty(line);

  function onOpenChange(next: boolean) {
    if (next) {
      setQty(line.qty ?? "");
      setSupplied(line.qtySupplied ?? "");
    }
    setOpen(next);
  }

  function save(e: FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const result = await setLineQuantities({ lineId: line.lineId, qty, qtySupplied: supplied });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(result.message);
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          title="עדכון כמות מוזמנת ומסופקת"
          className="group -mx-1.5 inline-flex flex-col items-start rounded-md px-1.5 py-0.5 text-start hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span className="flex items-center gap-1 whitespace-nowrap">
            <span>
              <bdi dir="ltr">{line.qtySupplied === null ? "—" : formatNumber(line.qtySupplied)}</bdi>
              {" מתוך "}
              <bdi dir="ltr">{formatNumber(line.qty)}</bdi>
            </span>
            <Pencil className="size-3 text-muted-foreground opacity-60 group-hover:opacity-100" />
          </span>
          {line.qtySuppliedSource === "document" && (
            <span className="text-xs text-muted-foreground">לפי חשבונית</span>
          )}
          {missing !== null && missing > 0 && (
            <span className="text-xs font-medium text-orange-700 dark:text-orange-400">
              חסר <bdi dir="ltr">{formatNumber(missing)}</bdi>
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64" dir="rtl">
        <form onSubmit={save} className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`qty-${line.lineId}`}>כמות מוזמנת</Label>
              <Input
                id={`qty-${line.lineId}`}
                dir="ltr"
                inputMode="decimal"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`supplied-${line.lineId}`}>כמות מסופקת</Label>
              <Input
                id={`supplied-${line.lineId}`}
                dir="ltr"
                inputMode="decimal"
                autoFocus
                value={supplied}
                onChange={(e) => setSupplied(e.target.value)}
              />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {line.qtySuppliedSource === "document"
              ? "הכמות המסופקת מולאה מחשבוניות הספק. שינוי כאן גובר עליהן."
              : line.qtySuppliedSource === "manual"
                ? "הוזן ידנית. מחיקת הערך מחזירה לעדכון אוטומטי מחשבוניות הספק."
                : "מתעדכן מחשבוניות הספק. ערך שמוזן כאן הוא הסך הכול עד היום, והוא גובר."}
          </p>
          <div className="flex items-center gap-2">
            <Button type="submit" size="sm" disabled={pending}>
              {pending ? "שומר..." : "שמור"}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setSupplied(qty)}>
              סופק הכול
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}
