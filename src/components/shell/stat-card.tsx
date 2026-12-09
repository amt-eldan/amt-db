import Link from "next/link";
import { cn } from "@/lib/utils";

const tones = {
  default: "text-primary bg-primary/8 dark:bg-primary/16",
  success: "text-success-foreground bg-success/10 dark:bg-success/16",
  warning: "text-warning-foreground bg-warning/12 dark:bg-warning/16",
  danger: "text-destructive-foreground bg-destructive/8 dark:bg-destructive/16",
  info: "text-info-foreground bg-info/10 dark:bg-info/16",
  muted: "text-muted-foreground bg-muted",
} as const;

export type StatTone = keyof typeof tones;

/**
 * One figure with its label — the building block of every stat strip. Pass
 * `href` to make the whole tile a link to where the figure is handled, or
 * `onClick` + `active` to make it a filter toggle.
 */
export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "default",
  href,
  onClick,
  active,
  className,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  hint?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  tone?: StatTone;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  className?: string;
}) {
  const interactive = Boolean(href || onClick);
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[13px] font-medium text-muted-foreground">{label}</span>
        {Icon && (
          <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-lg", tones[tone])}>
            <Icon className="size-3.5" />
          </span>
        )}
      </div>
      <div className="mt-2 truncate font-heading text-xl font-bold tracking-tight tabular-nums leading-none sm:text-2xl">{value}</div>
      {hint && <div className="mt-1.5 truncate text-xs text-muted-foreground">{hint}</div>}
    </>
  );
  const classes = cn(
    "relative flex min-w-0 flex-col rounded-xl border bg-card p-4 text-start shadow-xs/5 transition-[box-shadow,border-color,background-color] duration-150",
    interactive && "cursor-pointer hover:border-primary/30 hover:shadow-md/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    active && "border-primary/50 ring-1 ring-primary/30 bg-primary/3",
    className,
  );
  if (href) {
    return (
      <Link href={href} className={classes}>
        {body}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-pressed={active} className={classes}>
        {body}
      </button>
    );
  }
  return <div className={classes}>{body}</div>;
}

export function StatGrid({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("grid grid-cols-2 gap-3 lg:grid-cols-4", className)}>{children}</div>;
}
