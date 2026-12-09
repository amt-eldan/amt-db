"use client";

import { useRef, useState } from "react";
import { CircleAlert, CircleCheck, FileText, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

/**
 * The drop target every PDF upload on the intake and invoice screens shares: a
 * large dashed area that takes a drag or a click, says which document it wants,
 * and dims while a file is being read. The upload logic stays with each caller —
 * this only collects the files.
 */
export function PdfDropzone({
  title,
  description,
  buttonLabel,
  busyLabel = "מעלה...",
  busy,
  disabled,
  multiple = true,
  icon: Icon = FileText,
  tone = "primary",
  compact,
  onFiles,
}: {
  title: React.ReactNode;
  description: React.ReactNode;
  buttonLabel: string;
  busyLabel?: string;
  busy: boolean;
  disabled?: boolean;
  multiple?: boolean;
  icon?: React.ComponentType<{ className?: string }>;
  /** "info" marks the purchase-order upload apart from the customer-order one. */
  tone?: "primary" | "info";
  compact?: boolean;
  onFiles: (files: FileList | null) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const blocked = busy || disabled;

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (blocked) return;
    onFiles(e.dataTransfer.files);
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!blocked) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      className={cn(
        "group/drop relative flex items-center gap-4 rounded-2xl border-2 border-dashed bg-card/60 text-start transition-[border-color,background-color,opacity] duration-150",
        compact ? "flex-row flex-wrap p-4" : "flex-col p-8 text-center sm:p-10",
        dragging
          ? tone === "info"
            ? "border-info bg-info/6"
            : "border-primary bg-primary/5"
          : "border-border hover:border-primary/40 hover:bg-card",
        blocked && "opacity-70",
      )}
    >
      <span
        className={cn(
          "flex shrink-0 items-center justify-center rounded-xl transition-transform duration-200 group-hover/drop:-translate-y-0.5",
          compact ? "size-11" : "size-14",
          tone === "info" ? "bg-info/10 text-info-foreground" : "bg-primary/8 text-primary dark:bg-primary/16",
        )}
      >
        {busy ? <Spinner className="size-5" /> : <Icon className={compact ? "size-5" : "size-6"} />}
      </span>
      <div className={cn("flex min-w-0 flex-col gap-1", compact ? "flex-1 min-w-48" : "items-center")}>
        <p className="font-medium text-foreground">{title}</p>
        <p className={cn("text-sm text-muted-foreground text-pretty", !compact && "max-w-md")}>
          {description}
        </p>
      </div>
      <Button
        type="button"
        variant={compact ? "outline" : "default"}
        disabled={blocked}
        loading={busy}
        onClick={() => inputRef.current?.click()}
        className={compact ? undefined : "mt-1"}
      >
        <Upload />
        {busy ? busyLabel : buttonLabel}
      </Button>
      {!compact && (
        <p className="text-xs text-muted-foreground/80">או גרירת קובץ PDF לכאן{multiple ? " — אפשר כמה יחד" : ""}</p>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="application/pdf"
        multiple={multiple}
        hidden
        onChange={(e) => {
          onFiles(e.target.files);
          e.target.value = "";
        }}
      />
    </div>
  );
}

export type FileStatus = "pending" | "extracting" | "success" | "failed";

export interface FileProgress {
  name: string;
  status: FileStatus;
  error?: string;
}

const STATUS_LABELS: Record<FileStatus, string> = {
  pending: "ממתין",
  extracting: "מחלץ",
  success: "הצליח",
  failed: "נכשל",
};

const STATUS_BADGES: Record<FileStatus, "outline" | "info" | "success" | "error"> = {
  pending: "outline",
  extracting: "info",
  success: "success",
  failed: "error",
};

/** The per-file list under a dropzone while (and after) a batch is read. */
export function UploadProgressList({
  items,
  extractingLabel,
}: {
  items: FileProgress[];
  extractingLabel: string;
}) {
  if (items.length === 0) return null;
  const done = items.filter((p) => p.status === "success" || p.status === "failed").length;
  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-xs/5">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="font-medium">קבצים</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {done} / {items.length}
        </span>
      </div>
      <Progress value={(done / items.length) * 100} />
      <ul className="flex flex-col divide-y">
        {items.map((p, i) => (
          <li key={`${p.name}-${i}`} className="flex flex-col gap-1 py-2 first:pt-0 last:pb-0">
            <div className="flex items-center gap-2 text-sm">
              {p.status === "extracting" && <Spinner className="size-4 text-muted-foreground" />}
              {p.status === "success" && <CircleCheck className="size-4 text-success" />}
              {p.status === "failed" && <CircleAlert className="size-4 text-destructive" />}
              {p.status === "pending" && <FileText className="size-4 text-muted-foreground" />}
              <bdi dir="ltr" className="min-w-0 flex-1 truncate">
                {p.name}
              </bdi>
              <Badge variant={STATUS_BADGES[p.status]}>{STATUS_LABELS[p.status]}</Badge>
            </div>
            {p.status === "extracting" && (
              <p className="ps-6 text-xs text-muted-foreground">{extractingLabel}</p>
            )}
            {p.status === "failed" && p.error && (
              <p className="ps-6 text-xs text-destructive-foreground">{p.error}</p>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
