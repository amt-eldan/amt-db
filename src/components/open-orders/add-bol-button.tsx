"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Plus, X } from "lucide-react";
import { toast } from "sonner";
import { addLineBol, removeLineBol, type ActionResult } from "@/app/actions/orders";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { LineRow } from "@/db/queries";
import { lineBols } from "@/lib/shipments";

/** Adds a waybill to the line, next to the ones it has. */
export function AddBolButton({ line }: { line: LineRow }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [bol, setBol] = useState("");
  const [carrier, setCarrier] = useState("");
  const [pending, startTransition] = useTransition();
  const bols = lineBols(line);

  function onOpenChange(next: boolean) {
    if (next) {
      setBol("");
      setCarrier("");
    }
    setOpen(next);
  }

  function run(action: () => Promise<ActionResult>) {
    startTransition(async () => {
      const result = await action();
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(result.message);
      setOpen(false);
      router.refresh();
    });
  }

  function save(e: FormEvent) {
    e.preventDefault();
    run(() => addLineBol({ lineId: line.lineId, bol, carrier }));
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost" className="-mx-1.5 h-6 gap-1 px-1.5 text-xs text-muted-foreground">
          <Plus className="size-3" />
          הוסף שטר
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72" dir="rtl">
        <form onSubmit={save} className="flex flex-col gap-3">
          {bols.length > 0 && (
            <ul className="flex flex-col gap-1" aria-label="שטרי מטען בשורה">
              {bols.map((b) => (
                <li key={b} className="flex items-center justify-between gap-2">
                  <bdi dir="ltr" className="truncate">{b}</bdi>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 gap-1 px-1.5 text-xs text-destructive"
                    disabled={pending}
                    onClick={() => run(() => removeLineBol(line.lineId, b))}
                  >
                    <X className="size-3" />
                    הסר
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`bol-${line.lineId}`}>
              {bols.length > 0 ? "שטר מטען נוסף" : "שטר מטען"}
            </Label>
            <Input id={`bol-${line.lineId}`} dir="ltr" autoFocus value={bol} onChange={(e) => setBol(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`carrier-${line.lineId}`}>חברת הובלה</Label>
            <Input id={`carrier-${line.lineId}`} value={carrier} onChange={(e) => setCarrier(e.target.value)} />
          </div>
          <Button type="submit" size="sm" className="self-start" disabled={pending}>
            {pending ? "שומר..." : "הוסף"}
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
