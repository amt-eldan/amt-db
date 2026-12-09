"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, FileText, FileUp, UploadCloud, X } from "lucide-react";
import { toast } from "sonner";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

type FileStatus = "pending" | "extracting" | "success" | "failed";

interface FileProgress {
  name: string;
  status: FileStatus;
  error?: string;
}

const STATUS_LABELS: Record<FileStatus, string> = {
  pending: "ממתין",
  extracting: "מחלץ",
  success: "ממתין לאישור",
  failed: "נכשל",
};

const STATUS_BADGE: Record<FileStatus, BadgeProps["variant"]> = {
  pending: "secondary",
  extracting: "info",
  success: "success",
  failed: "error",
};

/**
 * Courier-invoice upload: Claude reads the document and every shipment on it, and
 * the result lands in the pending list — never straight into the ledger.
 */
export function UploadCourierInvoiceButton() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<FileProgress[]>([]);

  function setStatus(index: number, status: FileStatus, error?: string) {
    setProgress((prev) => prev.map((p, i) => (i === index ? { ...p, status, error } : p)));
  }

  async function uploadOne(file: File): Promise<{ ok: boolean; error?: string }> {
    const body = new FormData();
    body.append("file", file);

    let res: Response;
    try {
      res = await fetch("/api/courier-invoices", { method: "POST", body });
    } catch {
      return { ok: false, error: "שליחת הקובץ נכשלה — בדוק את החיבור לרשת" };
    }

    // The proxy redirects an expired session to the /login HTML page, so the body
    // is not always JSON.
    let data: {
      error?: string;
      courier?: string;
      invoiceNumber?: string;
      shipments?: number;
      matched?: number;
      guessed?: number;
      warnings?: string[];
    } | null = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }

    if (!res.ok) {
      return {
        ok: false,
        error:
          data?.error ??
          (res.status === 401 || res.redirected
            ? "פג תוקף ההתחברות — יש להתחבר מחדש"
            : `החילוץ נכשל (${res.status})`),
      };
    }

    const shipments = data?.shipments ?? 0;
    const matched = data?.matched ?? 0;
    const guessed = data?.guessed ?? 0;
    // Guesses are counted apart from matches on purpose: "5 שויכו" reads as five
    // certainties, and a supplier guess is not one.
    const guessNote = guessed > 0 ? `, ${guessed} שויכו בהשערה לאישור` : "";
    toast.success(
      `${data?.courier ?? file.name} · ${data?.invoiceNumber ?? ""} — ${shipments} משלוחים, ${matched} שויכו אוטומטית${guessNote}. ממתין לאישור.`,
    );
    for (const warning of data?.warnings ?? []) toast.warning(warning);
    router.refresh();
    return { ok: true };
  }

  async function handleFiles(fileList: FileList | null) {
    const files = Array.from(fileList ?? []);
    if (files.length === 0) return;

    setUploading(true);
    setProgress(files.map((f) => ({ name: f.name, status: "pending" as const })));

    // Serial on purpose: extraction takes 10–40s per file, and running them in
    // parallel would push the function past its timeout.
    for (const [index, file] of files.entries()) {
      setStatus(index, "extracting");
      const result = await uploadOne(file);
      if (result.ok) {
        setStatus(index, "success");
      } else {
        // A failed file must not stop the rest; the row stays on screen so the
        // user can retry it or fall back to the manual form.
        setStatus(index, "failed", result.error);
        toast.error(`${file.name}: ${result.error}`);
      }
    }

    setUploading(false);
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (uploading) return;
    void handleFiles(e.dataTransfer.files);
  }

  return (
    <div className="flex flex-col gap-3">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!uploading) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          "group relative flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed bg-card px-6 py-8 text-center transition-[border-color,background-color,opacity] duration-150 sm:flex-row sm:text-start",
          dragging ? "border-primary bg-primary/5" : "border-border hover:border-primary/40",
          uploading && "opacity-70",
        )}
      >
        <span
          className={cn(
            "flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary/8 text-primary transition-transform dark:bg-primary/16",
            dragging && "scale-110",
          )}
        >
          <UploadCloud className="size-6" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="font-medium">
            {dragging ? "שחרר כאן להעלאה" : "גרור לכאן קובץ PDF של חשבונית בלדר"}
          </p>
          <p className="text-sm text-pretty text-muted-foreground">
            הבלדר, מספר החשבונית והמשלוחים מחולצים אוטומטית מהמסמך, וכל משלוח מקושר לשורה לפי
            מספר שטר המטען. החשבונית תמתין לאישור שלך.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          loading={uploading}
          onClick={() => inputRef.current?.click()}
        >
          <FileUp />
          {uploading ? "מעלה..." : "בחירת קובץ"}
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf"
          multiple
          hidden
          onChange={(e) => {
            void handleFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {progress.length > 0 && (
        <ul className="flex flex-col divide-y overflow-hidden rounded-xl border bg-card shadow-xs/5">
          {progress.map((p, i) => (
            <li key={`${p.name}-${i}`} className="flex flex-col gap-1.5 px-4 py-3">
              <div className="flex items-center gap-2.5 text-sm">
                <span
                  className={cn(
                    "flex size-7 shrink-0 items-center justify-center rounded-lg",
                    p.status === "success" && "bg-success/10 text-success-foreground",
                    p.status === "failed" && "bg-destructive/8 text-destructive-foreground",
                    (p.status === "pending" || p.status === "extracting") &&
                      "bg-muted text-muted-foreground",
                  )}
                >
                  {p.status === "extracting" && <Spinner className="size-3.5" />}
                  {p.status === "success" && <Check className="size-3.5" />}
                  {p.status === "failed" && <X className="size-3.5" />}
                  {p.status === "pending" && <FileText className="size-3.5" />}
                </span>
                <bdi dir="ltr" className="min-w-0 flex-1 truncate font-medium">
                  {p.name}
                </bdi>
                <Badge variant={STATUS_BADGE[p.status]}>{STATUS_LABELS[p.status]}</Badge>
              </div>
              {p.status === "extracting" && (
                <div className="flex flex-col gap-1 ps-9.5">
                  <Skeleton className="h-1.5 w-full rounded-full" />
                  <p className="text-xs text-muted-foreground">
                    מחלץ את המשלוחים ומקשר אותם לשורות...
                  </p>
                </div>
              )}
              {p.status === "failed" && p.error && (
                <p className="ps-9.5 text-xs text-destructive-foreground">{p.error}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
