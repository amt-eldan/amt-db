import Link from "next/link";
import {
  Activity,
  ArrowLeft,
  Bike,
  CalendarRange,
  CircleAlert,
  CircleCheck,
  Clock,
  Coins,
  LayoutDashboard,
  Mail,
  PackageCheck,
  ReceiptText,
  ShoppingCart,
  TriangleAlert,
  TrendingDown,
  TrendingUp,
  Truck,
  Users,
} from "lucide-react";
import { StatusDot } from "@/components/open-orders/status-dot";
import { PageHeader } from "@/components/shell/page-header";
import { StatCard, StatGrid } from "@/components/shell/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardDescription,
  CardHeader,
  CardPanel,
  CardTitle,
} from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import type { ActivityRow, MailUpdateRow } from "@/db/queries";
import { activityHref, describeActivity } from "@/lib/activity";
import type { DashboardData, RankedEntry } from "@/lib/dashboard";
import { countLabel, formatDate, formatILS } from "@/lib/format";
import { isMailUpdateKind, MAIL_UPDATE_LABELS } from "@/lib/mail-updates";
import { STATUS_LABELS, type LineStatus } from "@/lib/status";
import { cn } from "@/lib/utils";
import { TrendChart } from "./trend-chart";

const STATUS_ORDER: LineStatus[] = ["red", "orange", "blue", "green", "neutral"];
const STATUS_FILLS: Record<LineStatus, string> = {
  red: "bg-red-500",
  orange: "bg-orange-400",
  blue: "bg-blue-500",
  green: "bg-green-500",
  neutral: "bg-muted-foreground/30",
};

/**
 * The management view: where the money is, what it turned into last month, and what
 * is waiting for someone. Every figure links to the page that can change it —
 * nothing here is a number you can only look at.
 */
export function DashboardView({
  data,
  activity,
  mailUpdates,
  today,
}: {
  data: DashboardData;
  activity: ActivityRow[];
  /** The newest supplier mail nobody has handled yet. */
  mailUpdates: MailUpdateRow[];
  today: string;
}) {
  const { open, month, docs } = data;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="דשבורד ניהול"
        icon={LayoutDashboard}
        description={
          <>
            תמונת מצב של ההזמנות, החשבוניות והרווחיות ·{" "}
            <span className="tabular-nums">{formatDate(today)}</span>
          </>
        }
        actions={
          <Button variant="outline" render={<Link href="/orders" />}>
            להזמנות הפתוחות
            <ArrowLeft />
          </Button>
        }
      />

      {/* ---- the four numbers that answer "how are we doing" ---- */}
      <StatGrid>
        <StatCard
          label="צבר פתוח"
          value={<Money value={open.value} />}
          hint={`${countLabel(open.lines, "שורה אחת", "שורות")} · ${countLabel(open.customers, "לקוח אחד", "לקוחות")}`}
          icon={ShoppingCart}
          href="/orders"
        />
        <StatCard
          label="רווח צפוי בצבר"
          value={<Money value={open.expectedProfit} signed />}
          hint={
            open.expectedProfitLines === open.lines
              ? "כל השורות הפתוחות"
              : `לפי ${countLabel(open.expectedProfitLines, "שורה אחת", "שורות")} שיש בהן מחיר קנייה`
          }
          icon={open.expectedProfit >= 0 ? TrendingUp : TrendingDown}
          tone={open.expectedProfit >= 0 ? "success" : "danger"}
          href="/orders"
        />
        <StatCard
          label={`רווח ${month.label}`}
          value={<Money value={month.profit} signed />}
          hint={
            month.margin === null
              ? "אין שורות בחודש"
              : `שיעור רווח ${(month.margin * 100).toFixed(1)}%${
                  month.pending > 0
                    ? ` · ${countLabel(month.pending, "שורה אחת ממתינה", "שורות ממתינות")} למחיר קנייה`
                    : ""
                }`
          }
          icon={Coins}
          tone={month.profit >= 0 ? "success" : "danger"}
          href={`/monthly?month=${month.ym}`}
        />
        <StatCard
          label={`מכירות ${month.label}`}
          value={<Money value={month.sale} />}
          hint={`${countLabel(month.lines, "שורה אחת", "שורות")}${
            month.open > 0 ? ` · ${month.open} עוד פתוחות` : ""
          } · משלוח ${formatILS(month.shipping)}`}
          icon={CalendarRange}
          tone="info"
          href={`/monthly?month=${month.ym}`}
        />
      </StatGrid>

      {month.stale && (
        <p className="-mt-3 text-xs text-muted-foreground">
          החודש המסוכם הוא {month.label} — החודש האחרון שיש בו שורות. בחודש הנוכחי עוד לא נקלטה
          אף הזמנה.
        </p>
      )}

      {/* ---- trend + what needs a human ---- */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">מכירות ורווח לפי חודש</CardTitle>
            <CardDescription>שישה חודשים אחרונים, באותו קנה מידה</CardDescription>
            <CardAction>
              <Button variant="ghost" size="sm" render={<Link href="/monthly" />}>
                פירוט מלא
                <ArrowLeft />
              </Button>
            </CardAction>
          </CardHeader>
          <CardPanel>
            <TrendChart points={data.trend} />
          </CardPanel>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              דורש טיפול
              {data.alerts.length > 0 && (
                <Badge variant="error" className="tabular-nums">
                  {data.alerts.length}
                </Badge>
              )}
            </CardTitle>
            <CardDescription>פערים שמחכים למישהו</CardDescription>
          </CardHeader>
          <CardPanel className="flex flex-col gap-1 pt-0">
            {data.alerts.length === 0 ? (
              <Empty className="py-6">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <CircleCheck className="text-success" />
                  </EmptyMedia>
                  <EmptyTitle className="text-base">הכל מעודכן</EmptyTitle>
                  <EmptyDescription>אין פערים פתוחים.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              data.alerts.map((alert) => (
                <Link
                  key={alert.id}
                  href={alert.href}
                  className="group flex items-center gap-3 rounded-lg border border-transparent px-2.5 py-2 text-sm transition-colors hover:border-border hover:bg-muted/60"
                >
                  <span
                    className={cn(
                      "flex size-7 shrink-0 items-center justify-center rounded-lg",
                      alert.tone === "danger"
                        ? "bg-destructive/8 text-destructive-foreground dark:bg-destructive/16"
                        : alert.tone === "warning"
                          ? "bg-warning/12 text-warning-foreground dark:bg-warning/16"
                          : "bg-muted text-muted-foreground",
                    )}
                  >
                    {alert.tone === "danger" ? (
                      <CircleAlert className="size-3.5" />
                    ) : alert.tone === "warning" ? (
                      <TriangleAlert className="size-3.5" />
                    ) : (
                      <Clock className="size-3.5" />
                    )}
                  </span>
                  <span className="flex-1 leading-snug">{alert.label}</span>
                  <Badge
                    variant={alert.tone === "danger" ? "error" : alert.tone === "warning" ? "warning" : "secondary"}
                    className="shrink-0 tabular-nums"
                  >
                    {alert.count}
                  </Badge>
                  <ArrowLeft className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                </Link>
              ))
            )}
          </CardPanel>
        </Card>
      </div>

      {mailUpdates.length > 0 && <MailUpdatesCard updates={mailUpdates} />}

      {/* ---- pipeline health + who we sell to and buy from ---- */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <PackageCheck className="size-4 text-muted-foreground" />
              מצב השורות הפתוחות
            </CardTitle>
            <CardDescription className="tabular-nums">
              {countLabel(open.lines, "שורה אחת פתוחה", "שורות פתוחות")}
            </CardDescription>
          </CardHeader>
          <CardPanel className="flex flex-col gap-4">
            {open.lines === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">אין שורות פתוחות.</p>
            ) : (
              <>
                <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
                  {STATUS_ORDER.filter((s) => open.byStatus[s] > 0).map((status) => (
                    <div
                      key={status}
                      className={cn("first:rounded-s-full last:rounded-e-full", STATUS_FILLS[status])}
                      style={{ width: `${(open.byStatus[status] / open.lines) * 100}%` }}
                    />
                  ))}
                </div>
                <div className="flex flex-col gap-0.5 text-sm">
                  {STATUS_ORDER.map((status) => (
                    <Link
                      key={status}
                      href="/orders"
                      className="flex items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors hover:bg-muted/60"
                    >
                      <StatusDot status={status} />
                      <span className="flex-1 text-muted-foreground">{STATUS_LABELS[status]}</span>
                      <span className="font-semibold tabular-nums">{open.byStatus[status]}</span>
                      <span className="w-10 text-end text-xs text-muted-foreground tabular-nums">
                        {Math.round((open.byStatus[status] / open.lines) * 100)}%
                      </span>
                    </Link>
                  ))}
                </div>
              </>
            )}
          </CardPanel>
        </Card>

        <RankedCard
          title="לקוחות לפי צבר פתוח"
          icon={<Users className="size-4" />}
          entries={data.topCustomers}
          emptyText="אין שורות פתוחות."
          oneLabel="שורה אחת"
          manyLabel="שורות"
          href="/orders"
          barClassName="bg-primary"
        />

        <RankedCard
          title="ספקים לפי חשבוניות שהתקבלו"
          icon={<ReceiptText className="size-4" />}
          entries={data.topSuppliers}
          emptyText="אין עדיין חשבוניות ספק בשקלים."
          oneLabel="חשבונית אחת"
          manyLabel="חשבוניות"
          href="/invoices"
          barClassName="bg-chart-2"
        />
      </div>

      {/* ---- the documents behind the numbers ---- */}
      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-muted-foreground">מסמכים</h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <StatCard
            label="חשבוניות ספק"
            value={<Money value={docs.supplierIls} />}
            hint={`${countLabel(docs.supplierCount, "חשבונית אחת", "חשבוניות")}${
              docs.supplierUnlinked > 0 ? ` · ${docs.supplierUnlinked} בלי הזמנה מקושרת` : ""
            }`}
            icon={ReceiptText}
            tone={docs.supplierUnlinked > 0 ? "warning" : "muted"}
            href="/invoices"
          />
          <StatCard
            label="חשבוניות בלדר"
            value={<Money value={docs.courierIls} />}
            hint={`${countLabel(docs.courierCount, "חשבונית אחת", "חשבוניות")}${
              docs.courierUnallocated > 0 ? ` · ${docs.courierUnallocated} בלי שיוך` : ""
            }`}
            icon={Bike}
            tone={docs.courierUnallocated > 0 ? "warning" : "muted"}
            href="/courier"
          />
          <StatCard
            label="עלות משלוח שנרשמה לשורות"
            value={<Money value={docs.courierAllocated} />}
            hint="מתוך חשבוניות הבלדר שאושרו"
            icon={Truck}
            tone="muted"
            href="/courier"
          />
        </div>
      </section>

      {/* ---- what happened lately ---- */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Activity className="size-4 text-muted-foreground" />
            פעילות אחרונה
          </CardTitle>
        </CardHeader>
        <CardPanel>
          {activity.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">אין עדיין פעילות.</p>
          ) : (
            <ol className="relative flex flex-col">
              {activity.map((row, i) => {
                const href = activityHref(row.entity);
                const text = describeActivity(row.entity, row.action);
                return (
                  <li key={row.id} className="relative flex items-center gap-3 py-2 text-sm">
                    {/* the timeline rail */}
                    {i < activity.length - 1 && (
                      <span aria-hidden className="absolute start-[5px] top-1/2 h-full w-px bg-border" />
                    )}
                    <span
                      aria-hidden
                      className="relative z-10 size-[11px] shrink-0 rounded-full border-2 border-primary/60 bg-card"
                    />
                    {href ? (
                      <Link
                        href={href}
                        className="flex-1 truncate underline-offset-4 hover:text-primary hover:underline"
                      >
                        {text}
                      </Link>
                    ) : (
                      <span className="flex-1 truncate">{text}</span>
                    )}
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums" dir="ltr">
                      {row.createdAt.toLocaleString("he-IL", {
                        day: "2-digit",
                        month: "2-digit",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </CardPanel>
      </Card>
    </div>
  );
}

/** A shekel figure, LTR so the sign and symbol sit right; `signed` colours it by sign. */
function Money({ value, signed }: { value: number; signed?: boolean }) {
  return (
    <span
      dir="ltr"
      className={cn(
        signed && value > 0 && "text-success-foreground",
        signed && value < 0 && "text-destructive-foreground",
      )}
    >
      {formatILS(value)}
    </span>
  );
}

/**
 * The newest supplier mail still waiting for someone: what each one is about,
 * for which purchase order and customer, and a way into the full list.
 */
function MailUpdatesCard({ updates }: { updates: MailUpdateRow[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Mail className="size-4 text-muted-foreground" />
          עדכונים מהספקים שממתינים לטיפול
          <Badge variant="info" className="tabular-nums">
            {updates.length}
          </Badge>
        </CardTitle>
        <CardAction>
          <Button variant="ghost" size="sm" render={<Link href="/updates" />}>
            לכל העדכונים
            <ArrowLeft />
          </Button>
        </CardAction>
      </CardHeader>
      <CardPanel className="pt-0">
        <ul className="flex flex-col divide-y">
          {updates.map((u) => {
            const kind = isMailUpdateKind(u.kind) ? u.kind : null;
            const customers = [...new Set(u.lines.map((l) => l.customerName))].join(", ");
            return (
              <li key={u.id}>
                <Link
                  href={kind ? `/updates?kind=${kind}` : "/updates"}
                  className="-mx-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg px-2 py-2.5 text-sm transition-colors hover:bg-muted/60"
                >
                  {kind && (
                    <Badge variant={kind === "delay" ? "error" : "outline"} className="shrink-0">
                      {MAIL_UPDATE_LABELS[kind]}
                    </Badge>
                  )}
                  <span className="font-medium">
                    PO <bdi dir="ltr">{u.poNumber}</bdi>
                  </span>
                  {u.supplier && <span className="text-muted-foreground">· {u.supplier}</span>}
                  {customers && <span className="text-muted-foreground">· {customers}</span>}
                  <span className="min-w-40 flex-1 truncate text-muted-foreground">
                    {u.quote ?? u.subject ?? ""}
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums" dir="ltr">
                    {formatDate(u.receivedAt)}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </CardPanel>
    </Card>
  );
}

/**
 * A ranked list as bars: one series, so no legend — the label names it and every
 * bar carries its own value.
 */
function RankedCard({
  title,
  icon,
  entries,
  emptyText,
  oneLabel,
  manyLabel,
  href,
  barClassName,
}: {
  title: string;
  icon: React.ReactNode;
  entries: RankedEntry[];
  emptyText: string;
  oneLabel: string;
  manyLabel: string;
  href: string;
  barClassName: string;
}) {
  const max = Math.max(...entries.map((e) => e.value), 1);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <span className="text-muted-foreground">{icon}</span>
          {title}
        </CardTitle>
        <CardAction>
          <Button variant="ghost" size="xs" render={<Link href={href} />}>
            הכל
          </Button>
        </CardAction>
      </CardHeader>
      <CardPanel>
        {entries.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{emptyText}</p>
        ) : (
          <ol className="flex flex-col gap-3.5">
            {entries.map((entry, i) => (
              <li key={entry.name} className="flex flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className="w-4 shrink-0 text-xs text-muted-foreground tabular-nums">{i + 1}</span>
                    <span className="truncate font-medium">{entry.name}</span>
                  </span>
                  <span className="shrink-0 whitespace-nowrap tabular-nums" dir="ltr">
                    {formatILS(entry.value)}
                  </span>
                </div>
                <div className="flex items-center gap-2 ps-6">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn("h-full rounded-full", barClassName)}
                      style={{ width: `${Math.max(2, (entry.value / max) * 100)}%` }}
                    />
                  </div>
                  <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">
                    {countLabel(entry.count, oneLabel, manyLabel)}
                  </span>
                </div>
              </li>
            ))}
          </ol>
        )}
      </CardPanel>
    </Card>
  );
}
