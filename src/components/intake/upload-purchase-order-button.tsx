"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CircleCheck, CircleX, Receipt, Save } from "lucide-react";
import { toast } from "sonner";
import { applyPurchaseOrder } from "@/app/actions/purchase-order";
import {
  CURRENCY_LABELS,
  CURRENCY_SYMBOLS,
  type PurchaseCurrency,
} from "@/lib/currency";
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PdfDropzone } from "./pdf-dropzone";

/** One purchase-order line and the order line it would land on. */
interface Proposal {
  index: number;
  pn: string | null;
  sku: string | null;
  qty: number | null;
  unitCost: number | null;
  notes: string | null;
  lineId: number | null;
  matchedBy?: string;
  tieBrokenBy?: string;
  orderNumber?: string | null;
  customerName?: string | null;
  lineQty?: string | null;
  existingBuyPrice?: string | null;
  ok: boolean;
  reason?: string;
  warnings?: string[];
}

interface Preview {
  poNumber: string;
  supplier: string;
  orderDate: string | null;
  currency: PurchaseCurrency;
  sourceFile: string;
  warnings: string[];
  proposals: Proposal[];
  matchable: number;
}

/**
 * Uploading **our** purchase order to a supplier, to get the unit buy price onto
 * the lines it belongs to.
 *
 * Separate from the customer-order upload right next to it, and labelled to say
 * so, because the two documents are mirror images: one carries what a customer
 * pays us, the other what we pay a supplier, and the extractors refuse each
 * other's documents outright. Two buttons that each name their document is the
 * only version of this screen where the distinction is visible at the moment it
 * matters — before the file is chosen.
 *
 * Nothing is written by the upload. What comes back is a proposal, shown as a
 * table of "this cost would go on that line", and applying it is a second,
 * deliberate click.
 */
export function UploadPurchaseOrderButton() {
  const router = useRouter();
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [applying, startApply] = useTransition();

  async function upload(file: File) {
    setUploading(true);
    setPreview(null);
    const body = new FormData();
    body.append("file", file);

    let res: Response;
    try {
      res = await fetch("/api/upload-purchase-order", { method: "POST", body });
    } catch {
      setUploading(false);
      toast.error("שליחת הקובץ נכשלה — בדוק את החיבור לרשת");
      return;
    }

    // An expired session is answered with the /login HTML page, not JSON.
    let data: (Preview & { error?: string }) | null = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    setUploading(false);

    if (!res.ok || !data || data.error) {
      toast.error(
        data?.error ??
          (res.status === 401 || res.redirected
            ? "פג תוקף ההתחברות — יש להתחבר מחדש"
            : `החילוץ נכשל (${res.status})`),
      );
      return;
    }

    setPreview(data);
    if (data.matchable === 0) {
      toast.warning("לא נמצאה אף שורה שאפשר לשייך לה מחיר — ראה את הפירוט");
    }
  }

  function apply() {
    if (!preview) return;
    const matches = preview.proposals
      .filter((p) => p.ok && p.lineId !== null && p.unitCost !== null)
      .map((p) => ({ lineId: p.lineId!, unitCost: p.unitCost!, qty: p.qty }));

    startApply(async () => {
      const result = await applyPurchaseOrder({
        poNumber: preview.poNumber,
        supplier: preview.supplier,
        currency: preview.currency,
        sourceFile: preview.sourceFile,
        matches,
      });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(
        result.written === 1
          ? "מחיר קנייה נשמר על שורה אחת"
          : `מחירי קנייה נשמרו על ${result.written} שורות`,
      );
      if (result.skipped > 0) {
        const reasons = result.results.filter((r) => r.status === "skipped").map((r) => r.reason);
        toast.warning(`${result.skipped} שורות דולגו: ${[...new Set(reasons)].join("; ")}`);
      }
      setPreview(null);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <PdfDropzone
        compact
        tone="info"
        multiple={false}
        icon={Receipt}
        title="הזמנת רכש שלנו לספק"
        description="מכאן נקלט מחיר הקנייה ליחידה. זה לא המסך להזמנות שלקוחות שולחים אלינו."
        buttonLabel="העלאת הזמנת רכש"
        busyLabel="מחלץ..."
        busy={uploading}
        disabled={applying}
        onFiles={(files) => {
          const file = files?.[0];
          if (file) void upload(file);
        }}
      />

      {preview && (
        <Card className="overflow-hidden">
          <CardHeader className="border-b">
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              <Badge variant="info" size="lg" dir="ltr">
                {preview.poNumber}
              </Badge>
              <span>{preview.supplier || "ספק לא זוהה"}</span>
              <Badge variant="outline">
                {CURRENCY_SYMBOLS[preview.currency]} {CURRENCY_LABELS[preview.currency]}
              </Badge>
              {preview.orderDate && (
                <span className="text-sm font-normal text-muted-foreground tabular-nums" dir="ltr">
                  {preview.orderDate}
                </span>
              )}
            </CardTitle>
            <CardDescription>
              <span className="font-medium text-foreground tabular-nums">{preview.matchable}</span> מתוך{" "}
              <span className="tabular-nums">{preview.proposals.length}</span> שורות ישויכו. שום דבר לא
              נשמר עד הלחיצה על &quot;שמור&quot;.
            </CardDescription>
          </CardHeader>

          <CardPanel className="flex flex-col gap-4 pt-4">
            {preview.warnings.length > 0 && (
              <Alert variant="warning">
                <AlertTriangle />
                <AlertTitle>לבדיקה</AlertTitle>
                <AlertDescription>
                  <ul className="list-disc space-y-0.5 ps-4">
                    {preview.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}

            <div className="overflow-hidden rounded-xl border">
              <Table>
                <TableHeader className="bg-muted/50">
                  <TableRow>
                    <TableHead className="w-8">#</TableHead>
                    <TableHead>P/N</TableHead>
                    <TableHead>כמות בהזמנת הרכש</TableHead>
                    <TableHead>כמות בשורה</TableHead>
                    <TableHead>מחיר ליח&apos;</TableHead>
                    <TableHead>ישויך לשורה</TableHead>
                    <TableHead>הערות</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {preview.proposals.map((p) => (
                    <TableRow key={p.index} className={p.ok ? undefined : "bg-muted/30 text-muted-foreground"}>
                      <TableCell className="text-muted-foreground tabular-nums">{p.index}</TableCell>
                      <TableCell dir="ltr" className="font-mono text-xs">
                        {p.pn ?? p.sku ?? "—"}
                      </TableCell>
                      <TableCell dir="ltr" className="tabular-nums">{p.qty ?? "—"}</TableCell>
                      <TableCell
                        dir="ltr"
                        className={
                          p.ok && p.qty !== null && p.lineQty && Number(p.lineQty) !== p.qty
                            ? "font-medium text-warning-foreground tabular-nums"
                            : "text-muted-foreground tabular-nums"
                        }
                      >
                        {p.ok ? (p.lineQty ?? "ריק — יתמלא") : "—"}
                      </TableCell>
                      <TableCell dir="ltr" className="whitespace-nowrap tabular-nums">
                        {p.unitCost === null ? "—" : `${CURRENCY_SYMBOLS[preview.currency]}${p.unitCost}`}
                      </TableCell>
                      <TableCell>
                        {p.ok && p.lineId !== null ? (
                          <span className="flex items-center gap-1.5">
                            <CircleCheck className="size-3.5 shrink-0 text-success" />
                            <span className="text-xs">
                              <bdi dir="ltr">{p.orderNumber}</bdi>
                              {p.customerName ? ` · ${p.customerName}` : ""}
                            </span>
                          </span>
                        ) : (
                          <span className="flex items-center gap-1.5">
                            <CircleX className="size-3.5 shrink-0 text-destructive" />
                            <span className="text-xs text-muted-foreground">לא ישויך</span>
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="max-w-64 whitespace-normal text-xs text-muted-foreground">
                        {p.reason ?? p.warnings?.join(" · ") ?? (p.tieBrokenBy === "qty" ? "הותאם לפי כמות" : "")}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <p className="text-xs leading-relaxed text-muted-foreground">
              {preview.currency === "ILS"
                ? "המחירים בשקלים ונרשמים כמחיר הקנייה, אלא אם כבר הוזן מחיר ידני."
                : `המחירים נשמרים ב${CURRENCY_LABELS[preview.currency]}. ההמרה לשקלים נעשית בשער היציג של בנק ישראל לתאריך המסירה — שורה שעוד לא נמסרה תקבל את הסכום בשקלים כשהספקית תאשר מסירה.`}{" "}
              הכמות והמחיר מהזמנת הרכש נשמרים גם בנפרד, להשוואה מול מה שהוזן ידנית בסיכום החודשי.
            </p>
          </CardPanel>

          <CardFooter className="gap-2 border-t bg-muted/40 py-3 in-[[data-slot=card]:has(>[data-slot=card-panel])]:pt-3">
            <Button
              type="button"
              loading={applying}
              disabled={applying || preview.matchable === 0}
              onClick={apply}
            >
              <Save />
              שמור מחירי קנייה ({preview.matchable})
            </Button>
            <Button type="button" variant="ghost" disabled={applying} onClick={() => setPreview(null)}>
              בטל
            </Button>
          </CardFooter>
        </Card>
      )}
    </div>
  );
}
