import { cn } from "@/lib/utils";

/**
 * The AMT mark: a chip outline with a trace running through it. Drawn in
 * currentColor on a gradient tile so it reads on the dark sidebar and on white.
 */
export function BrandMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-linear-to-br from-[#2f5bea] via-[#1d4ed8] to-[#06b6d4] text-white shadow-sm shadow-blue-900/30 ring-1 ring-white/15 ring-inset",
        className,
      )}
    >
      <svg viewBox="0 0 24 24" fill="none" className="size-[60%]" strokeWidth={1.8} stroke="currentColor">
        <rect x="6" y="6" width="12" height="12" rx="2.5" />
        <path d="M9 2.5v3.5M15 2.5v3.5M9 18v3.5M15 18v3.5M2.5 9H6M2.5 15H6M18 9h3.5M18 15h3.5" strokeLinecap="round" />
        <path d="M9.5 14.5 12 9.5l2.5 5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}
