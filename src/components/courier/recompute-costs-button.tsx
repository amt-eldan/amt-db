"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Calculator } from "lucide-react";
import { toast } from "sonner";
import {
  applyCourierRecompute,
  previewCourierRecompute,
  type RecomputeReport,
} from "@/app/actions/courier";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { SkipReason } from "@/lib/courier-recompute";
import { formatILS } from "@/lib/format";

const REASONS: Record<SkipReason, string> = {
  currency: "לא בשקלים",
  "no-breakdown": "אין פירוט סעיפים שמור",
  "manual-cost": "עלות המשלוח באחת השורות הוזנה ידנית",
  "lines-differ": "השיוך השמור שונה מהשורות שחויבו",
};

/**
 * Recomputing already approved invoices by the current rule. The first click only
 * reads: it shows every invoice whose cost would change, before and after. Writing
 * is a second, separate click.
 */
export function RecomputeCostsButton() {
  const router = useRouter();
  const [report, setReport] = useState<RecomputeReport | null>(null);
  const [pending, startTransition] = useTransition();

  function preview() {
    startTransition(async () => {
      try {
        setReport(await previewCourierRecompute());
      } catch {
        toast.error("שגיאה בחישוב הדוח");
      }
    });
  }

  function apply() {
    if (!report) return;
    startTransition(async () => {
      try {
        const result = await applyCourierRecompute(report.changes.map((c) => c.invoiceId));
        if (result.ok) toast.success(result.message);
        else toast.error(result.error);
      } catch {
        toast.error("העדכון נקטע. אפשר להריץ שוב — מה שכבר עודכן לא ישתנה");
      }
      setReport(null);
      router.refresh();
    });
  }

  return (
    <>
      <Button variant="outline" className="gap-1" disabled={pending} onClick={preview}>
        <Calculator className="size-4" />
        חישוב מחדש
      </Button>
      <Dialog open={!!report} onOpenChange={(open) => !open && !pending && setReport(null)}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>חישוב מחדש של חשבוניות שאושרו</DialogTitle>
            <DialogDescription>
              עלות בלי מע&quot;מ, וחלוקה לפי ערך הסחורה. שום דבר עוד לא נכתב.
            </DialogDescription>
          </DialogHeader>
          {report && (
            <div className="flex flex-col gap-3 text-sm">
              {report.changes.length === 0 ? (
                <p>אין חשבוניות לעדכון.</p>
              ) : (
                <>
                  <p className="font-medium">
                    {report.changes.length} חשבוניות: <bdi dir="ltr">{formatILS(report.before)}</bdi>{" "}
                    ← <bdi dir="ltr">{formatILS(report.after)}</bdi>
                  </p>
                  <table className="w-full text-start">
                    <thead className="text-xs text-muted-foreground">
                      <tr>
                        <th className="text-start font-normal">חשבונית</th>
                        <th className="text-start font-normal">שורות</th>
                        <th className="text-start font-normal">היום</th>
                        <th className="text-start font-normal">אחרי</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.changes.map((c) => (
                        <tr key={c.invoiceId} className="border-t">
                          <td className="py-1">
                            <bdi dir="ltr">{c.invoiceNumber}</bdi>
                          </td>
                          <td>{c.lineCount}</td>
                          <td>
                            <bdi dir="ltr">{formatILS(c.before)}</bdi>
                          </td>
                          <td>
                            <bdi dir="ltr">{formatILS(c.after)}</bdi>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
              {report.skipped.length > 0 && (
                <div className="text-xs text-muted-foreground">
                  <p className="font-medium">לא ישתנו ({report.skipped.length}):</p>
                  <ul>
                    {report.skipped.map((s) => (
                      <li key={s.invoiceId}>
                        <bdi dir="ltr">{s.invoiceNumber}</bdi> — {REASONS[s.reason]}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={pending} onClick={() => setReport(null)}>
              סגירה
            </Button>
            {report && report.changes.length > 0 && (
              <Button disabled={pending} onClick={apply}>
                {pending ? "מעדכן…" : `עדכון ${report.changes.length} חשבוניות`}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
