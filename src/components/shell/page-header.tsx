import { cn } from "@/lib/utils";

/**
 * The top of every screen: a title, one line saying what the screen is for, and
 * the screen's primary actions on the far side. Children render under the row —
 * usually a stat strip.
 */
export function PageHeader({
  title,
  description,
  icon: Icon,
  actions,
  className,
  children,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  actions?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={cn("flex flex-col gap-5", className)}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 items-start gap-3">
          {Icon && (
            <span className="mt-0.5 hidden size-10 shrink-0 items-center justify-center rounded-xl border bg-card text-primary shadow-xs/5 sm:flex">
              <Icon className="size-5" />
            </span>
          )}
          <div className="min-w-0">
            <h1 className="font-heading text-2xl font-bold tracking-tight text-balance">{title}</h1>
            {description && (
              <p className="mt-1 text-sm text-muted-foreground text-pretty">{description}</p>
            )}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}
