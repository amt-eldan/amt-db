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

export function UploadOrderButton() {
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
      res = await fetch("/api/upload-order", { method: "POST", body });
    } catch {
      return { ok: false, error: "שליחת הקובץ נכשלה — בדוק את החיבור לרשת" };
    }

    // The proxy redirects an expired session to the /login HTML page, so the
    // body is not always JSON.
    let data: {
      error?: string;
      orderNumber?: string;
      customer?: string;
      lineCount?: number;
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

    toast.success(
      `${data?.orderNumber ?? file.name} · ${data?.customer?.trim() || "לקוח לא זוהה"} — ${data?.lineCount ?? 0} שורות נקלטו לאישור`,
    );
    // One summary instead of a toast per warning: the warnings themselves are now
    // stored on the staged order and shown on its review card, so they no longer
    // have to be caught as they fly past.
    const warningCount = data?.warnings?.length ?? 0;
    if (warningCount > 0) {
      toast.warning(
        warningCount === 1
          ? "אזהרה אחת דורשת בדיקה — מוצגת בכרטיס האישור"
          : `${warningCount} אזהרות דורשות בדיקה — מוצגות בכרטיס האישור`,
      );
    }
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
        // user can retry it.
        setStatus(index, "failed", result.error);
        toast.error(`${file.name}: ${result.error}`);
      }
    }

    setUploading(false);
  }

  return (
    <div className="flex flex-col gap-3">
      <PdfDropzone
        title="הזמנת לקוח ב-PDF"
        description="הנתונים מחולצים אוטומטית מהמסמך וממתינים לאישורך בלשונית ״ממתינות לאישור״."
        buttonLabel="העלאת הזמנה"
        busy={uploading}
        onFiles={(files) => void handleFiles(files)}
      />
      <UploadProgressList items={progress} extractingLabel="מחלץ נתונים מההזמנה..." />
    </div>
  );
}
