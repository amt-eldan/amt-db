"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, MailSearch } from "lucide-react";
import { toast } from "sonner";
import { syncBolAction } from "@/app/actions/bol-sync";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import type { BolSyncSummary } from "@/lib/bol-sync";
import { cn } from "@/lib/utils";

/**
 * Asks the mailbox, now, whether a tracking number arrived for any open line that
 * still has none.
 *
 * The result always gets a dialog rather than a toast, even when nothing was
 * written — which is the common case once the mailbox is caught up. "Nothing was
 * written" and "the run could not read the mailbox" look identical from a toast,
 * and the difference is the whole point: one is fine and one needs someone to fix
 * a credential. So the run reports what it read, what it wrote, and what it is
 * handing back for a human to decide.
 */
export function BolSyncButton({ configured }: { configured: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [summary, setSummary] = useState<BolSyncSummary | null>(null);

  function run() {
    startTransition(async () => {
      const result = await syncBolAction();
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setSummary(result);
      if (result.written > 0) {
        toast.success(
          result.written === 1 ? "נוסף שטר מטען אחד" : `נוספו ${result.written} שטרי מטען`,
        );
        // The rows on screen were rendered before the write; without this the
        // dialog reports numbers the table behind it does not show yet.
        router.refresh();
      }
    });
  }

  if (!configured) {
    return (
      <Tooltip>
        {/* A span carries the tooltip: a disabled button fires no pointer events. */}
        <TooltipTrigger render={<span tabIndex={0} className="inline-flex" />}>
          <Button variant="outline" disabled>
            <MailSearch />
            סנכרון שטרי מטען
          </Button>
        </TooltipTrigger>
        <TooltipPopup>הגישה לתיבת המייל לא מוגדרת בשרת</TooltipPopup>
      </Tooltip>
    );
  }

  return (
    <>
      <Button variant="outline" onClick={run} loading={pending}>
        <MailSearch />
        {pending ? "סורק את התיבה..." : "סנכרון שטרי מטען"}
      </Button>

      <Dialog open={summary !== null} onOpenChange={(open) => !open && setSummary(null)}>
        <DialogPopup className="max-w-2xl">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/8 text-primary dark:bg-primary/16">
                <MailSearch className="size-5" />
              </span>
              <div>
                <DialogTitle>סנכרון שטרי מטען</DialogTitle>
                <DialogDescription className="mt-1">{summary && describe(summary)}</DialogDescription>
              </div>
            </div>
          </DialogHeader>

          {summary && (
            <DialogPanel className="flex flex-col gap-4">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Figure label="נכתבו" value={summary.written} highlight={summary.written > 0} />
                <Figure label="שורות בלי שטר" value={summary.worklist} />
                <Figure label="מיילים נקראו" value={summary.mailsRead} />
                <Figure label="לבדיקה" value={summary.review.length} warn={summary.review.length > 0} />
              </div>

              {summary.review.length > 0 && (
                <div className="flex flex-col gap-2">
                  <p className="flex items-center gap-1.5 text-sm font-medium">
                    <AlertTriangle className="size-4 text-warning" />
                    דורש בדיקה ידנית
                  </p>
                  {summary.review.map((item) => (
                    <div
                      key={`${item.lineId}-${item.bol}`}
                      className="flex flex-col gap-1.5 rounded-xl border bg-card p-3 text-sm shadow-xs/5"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium" dir="ltr">{item.orderNumber}</span>
                        <span className="text-muted-foreground">{item.customer}</span>
                        {item.carrier && <Badge variant="secondary">{item.carrier}</Badge>}
                        <Badge variant="outline" className="ms-auto">
                          ודאות <bdi dir="ltr" className="tabular-nums">{item.confidence.toFixed(2)}</bdi>
                        </Badge>
                      </div>
                      <p className="text-muted-foreground" dir="rtl">
                        נמצא <bdi dir="ltr" className="font-mono text-foreground">{item.bol}</bdi>
                        {item.poNumber && (
                          <>
                            {" · הזמנת רכש "}
                            <bdi dir="ltr">{item.poNumber}</bdi>
                          </>
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">{item.reason}</p>
                    </div>
                  ))}
                </div>
              )}

              {summary.truncated && (
                <p className="rounded-lg bg-warning/8 px-3 py-2 text-xs text-warning-foreground">
                  הריצה נעצרה כשנגמר לה הזמן ולא כיסתה את כל השורות. אפשר ללחוץ שוב — מה שנכתב כבר לא
                  יסרק מחדש.
                </p>
              )}
            </DialogPanel>
          )}

          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>סגור</DialogClose>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}

function Figure({
  label,
  value,
  highlight,
  warn,
}: {
  label: string;
  value: number;
  highlight?: boolean;
  warn?: boolean;
}) {
  return (
    <div className="rounded-xl border bg-muted/40 px-3 py-2.5">
      <p
        className={cn(
          "font-heading text-xl font-bold tabular-nums",
          highlight && "text-success-foreground",
          warn && "text-warning-foreground",
        )}
      >
        {value}
      </p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

/**
 * The run in one sentence. It leads with what changed, then what was looked at —
 * a run that wrote nothing is normal, and saying how much mail was read is what
 * makes that believable rather than suspicious.
 */
function describe(summary: BolSyncSummary): string {
  if (summary.worklist === 0) return "כל השורות הפתוחות כבר מכילות שטר מטען.";

  const parts = [
    summary.written > 0 ? `נכתבו ${summary.written} שטרי מטען` : "לא נכתב אף שטר מטען",
    `${summary.worklist} שורות בלי שטר מטען`,
    `${summary.mailsRead} מיילים נקראו`,
  ];
  if (summary.review.length > 0) parts.push(`${summary.review.length} דורשים בדיקה`);
  return `${parts.join(" · ")}.`;
}
