import { cn } from "@/lib/utils";
import type { LineStatus } from "@/lib/status";

/** The status palette, on the theme's semantic tokens so it follows dark mode. */
const DOT_COLORS: Record<LineStatus, string> = {
  green: "bg-success",
  blue: "bg-info",
  orange: "bg-warning",
  red: "bg-destructive",
  neutral: "bg-muted-foreground/35",
};

/** A soft halo around the dot — reads as "status" rather than as a bullet. */
const DOT_HALOS: Record<LineStatus, string> = {
  green: "ring-success/20",
  blue: "ring-info/20",
  orange: "ring-warning/25",
  red: "ring-destructive/20",
  neutral: "ring-transparent",
};

/**
 * Row backgrounds per status. Deliberately faint: the dot carries the colour,
 * and a table of saturated rows is unreadable.
 */
export const ROW_TINTS: Record<LineStatus, string> = {
  green: "bg-success/[0.05]",
  blue: "bg-info/[0.05]",
  orange: "bg-warning/[0.07]",
  red: "bg-destructive/[0.05]",
  neutral: "",
};

export const STATUS_LABELS: Record<LineStatus, string> = {
  green: "נמסר",
  blue: "במשלוח",
  orange: "סופק חלקי / תקלה",
  red: "מאחר",
  neutral: "במסלול",
};

/** Legend order: the statuses that need a human first. */
export const STATUS_ORDER: LineStatus[] = ["red", "orange", "blue", "green", "neutral"];

export function StatusDot({ status, className }: { status: LineStatus; className?: string }) {
  return (
    <span
      role="img"
      aria-label={STATUS_LABELS[status]}
      className={cn(
        "inline-block size-2.5 shrink-0 rounded-full ring-4",
        DOT_COLORS[status],
        DOT_HALOS[status],
        className,
      )}
    />
  );
}

export function StatusLegend({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground", className)}>
      {STATUS_ORDER.map((status) => (
        <span key={status} className="flex items-center gap-2">
          <StatusDot status={status} className="ring-2" /> {STATUS_LABELS[status]}
        </span>
      ))}
    </div>
  );
}
