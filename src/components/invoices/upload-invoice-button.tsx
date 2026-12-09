"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  PdfDropzone,
  UploadProgressList,
  type FileProgress,
  type FileStatus,
} from "@/components/intake/pdf-dropzone";

/** Manual invoice upload: drag a PDF (or several) and Claude reads each one. */
export function UploadInvoiceButton() {
  const router = useRouter();
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState<FileProgress[]>([]);

  function setStatus(index: number, status: FileStatus, error?: string) {
    setProgress((prev) => prev.map((p, i) => (i === index ? { ...p, status, error } : p)));
  }

  async function uploadOne(file: File): Promise<{ ok: boolean; error?: string }> {
    const body = new FormData();
    body.append("file", file);

    let res: Response;
    try {
      res = await fetch("/api/invoices", { method: "POST", body });
    } catch {
      return { ok: false, error: "שליחת הקובץ נכשלה — בדוק את החיבור לרשת" };
    }

    // The proxy redirects an expired session to the /login HTML page, so the
    // body is not always JSON.
    let data: {
      error?: string;
      supplier?: string;
      invoiceNumber?: string;
      amount?: string | null;
      currency?: string;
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

    const amount = data?.amount ? ` — ${data.amount} ${data.currency ?? ""}`.trimEnd() : "";
    toast.success(`${data?.supplier ?? file.name} · ${data?.invoiceNumber ?? ""}${amount}`);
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

  return (
    <div className="flex flex-col gap-3">
      <PdfDropzone
        title="העלאת חשבונית ספק"
        description="הספק, מספר החשבונית, התאריך והסכום מחולצים אוטומטית מהמסמך — והקובץ נשמר לצפייה."
        buttonLabel="בחירת קובץ PDF"
        busy={uploading}
        compact
        onFiles={(files) => void handleFiles(files)}
      />
      <UploadProgressList items={progress} extractingLabel="מחלץ נתונים מהחשבונית..." />
    </div>
  );
}
