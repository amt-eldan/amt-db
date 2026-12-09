"use client";

import { Tooltip, TooltipPopup, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { MonthPoint } from "@/lib/dashboard";
import { formatILS } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Sales and profit per month, six months back. Two bars per month rather than two
 * y-axes: both measures are shekels, so they belong on one scale and can be
 * compared by eye — which is the entire question ("how much of what we sold did we
 * keep?").
 *
 * Bar heights are percentages of the largest value on screen, so the shape is
 * honest even though there is no numeric axis; the exact figures are one hover
 * away and the month totals live in the monthly summary.
 */
export function TrendChart({ points }: { points: MonthPoint[] }) {
  // Profit can be negative; the scale has to cover the tallest thing drawn.
  const max = Math.max(...points.map((p) => Math.max(p.sale, Math.abs(p.profit))), 1);

  return (
    <TooltipProvider delay={0}>
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <div className="flex items-center gap-4">
            <Legend color="var(--chart-sales)" label="מכירות" />
            <Legend color="var(--chart-profit)" label="רווח" />
          </div>
          <span dir="ltr" className="tabular-nums">
            עד {formatILS(max)}
          </span>
        </div>

        <div className="relative h-52">
          {/* quiet guide lines at quarters of the scale */}
          <div aria-hidden className="pointer-events-none absolute inset-0 flex flex-col justify-between">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="border-t border-dashed border-border/70" />
            ))}
            <div className="border-t border-border" />
          </div>
          <div className="relative flex h-full items-end gap-1.5">
            {points.map((point) => (
              <Tooltip key={point.ym}>
                <TooltipTrigger
                  render={
                    <div
                      className="group flex h-full flex-1 cursor-default items-end justify-center gap-1 rounded-t-lg px-1 transition-colors hover:bg-muted/70"
                      aria-label={`${point.label}: מכירות ${formatILS(point.sale)}, רווח ${formatILS(point.profit)}`}
                    />
                  }
                >
                  <Bar value={point.sale} max={max} color="var(--chart-sales)" />
                  <Bar
                    value={Math.abs(point.profit)}
                    max={max}
                    color={point.profit < 0 ? "var(--destructive)" : "var(--chart-profit)"}
                  />
                </TooltipTrigger>
                <TooltipPopup className="min-w-44">
                  <div className="flex flex-col gap-1 py-0.5 text-xs">
                    <p className="font-semibold">{point.label}</p>
                    <TipRow color="var(--chart-sales)" label="מכירות" value={formatILS(point.sale)} />
                    <TipRow
                      color={point.profit < 0 ? "var(--destructive)" : "var(--chart-profit)"}
                      label="רווח"
                      value={formatILS(point.profit)}
                    />
                    <p className="mt-0.5 text-muted-foreground">
                      {point.lines} שורות
                      {point.open > 0 && ` · ${point.open} עוד פתוחות`}
                      {point.pending > 0 && ` · ${point.pending} בלי מחיר קנייה`}
                    </p>
                  </div>
                </TooltipPopup>
              </Tooltip>
            ))}
          </div>
        </div>

        <div className="flex gap-1.5 text-xs text-muted-foreground">
          {points.map((point) => (
            <span key={point.ym} className="flex-1 text-center">
              {point.label}
            </span>
          ))}
        </div>
      </div>
    </TooltipProvider>
  );
}

/** A bar keeps a visible stub at zero, so an empty month reads as empty, not missing. */
function Bar({ value, max, color }: { value: number; max: number; color: string }) {
  const height = value <= 0 ? 0 : Math.max(2, Math.round((value / max) * 100));
  return (
    <div
      className={cn(
        "w-full max-w-5 rounded-t-md transition-opacity group-hover:opacity-90",
        height === 0 && "border-b-2 border-dashed border-border",
      )}
      style={{ height: `${height}%`, backgroundColor: height === 0 ? undefined : color }}
    />
  );
}

function TipRow({ color, label, value }: { color: string; label: string; value: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="size-2 rounded-full" style={{ backgroundColor: color }} />
      <span className="flex-1">{label}</span>
      <bdi dir="ltr" className="font-medium tabular-nums">
        {value}
      </bdi>
    </div>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="size-2.5 rounded-[3px]" style={{ backgroundColor: color }} />
      {label}
    </span>
  );
}
