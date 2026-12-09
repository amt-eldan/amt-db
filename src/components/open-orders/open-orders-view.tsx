"use client";

import { useMemo, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  Bot,
  Check,
  ClipboardList,
  MoreHorizontal,
  Pencil,
  Search,
  SearchX,
  Trash2,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { deleteLine, setLineOpen, setManualStatus } from "@/app/actions/orders";
import { LateDeliveryBadge } from "@/components/lines/late-delivery-badge";
import { BolSyncButton } from "./bol-sync-button";
import { LineEditSheet } from "@/components/lines/line-edit-sheet";
import { ReceivedDate } from "@/components/lines/received-date";
import { PageHeader } from "@/components/shell/page-header";
import { StatCard, StatGrid } from "@/components/shell/stat-card";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";
import type { LineRow } from "@/db/queries";
import { formatDate, formatILS, formatNumber } from "@/lib/format";
import { lineStatus, type LineStatus } from "@/lib/status";
import { lineValue } from "@/lib/profit";
import { cn } from "@/lib/utils";
import { ROW_TINTS, STATUS_LABELS, STATUS_ORDER, StatusDot } from "./status-dot";

const STATUS_FILTERS: { value: string; label: string }[] = [
  { value: "all", label: "הכל" },
  ...STATUS_ORDER.map((status) => ({ value: status, label: STATUS_LABELS[status] })),
];

/** Open-line figures for the header cards — computed on the server, see page.tsx. */
export interface OpenStats {
  open: number;
  customers: number;
  late: number;
}

export function OpenOrdersView({
  lines,
  stats,
  showArchived,
  gmailConfigured,
}: {
  lines: LineRow[];
  stats: OpenStats;
  showArchived: boolean;
  /** Whether the server can read the mailbox — decided on the server, see page.tsx. */
  gmailConfigured: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // Search and status filter live in the URL too, so a refresh keeps them and a
  // filtered view can be sent as a link. Local state keeps typing instant; the
  // URL is written alongside with replace, so it doesn't pile up history.
  const [search, setSearchState] = useState(() => searchParams.get("q") ?? "");
  const [statusFilter, setStatusFilterState] = useState(
    () => {
      const fromUrl = searchParams.get("status");
      return STATUS_FILTERS.some((f) => f.value === fromUrl) ? fromUrl! : "all";
    },
  );

  function writeParam(key: string, value: string | null) {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set(key, value);
    else params.delete(key);
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  function setSearch(value: string) {
    setSearchState(value);
    writeParam("q", value.trim() || null);
  }

  function setStatusFilter(value: string) {
    setStatusFilterState(value);
    writeParam("status", value === "all" ? null : value);
  }
  const [editing, setEditing] = useState<LineRow | null>(null);
  const [deleting, setDeleting] = useState<LineRow | null>(null);
  // Optimistic manual-status overrides, applied immediately on "✓ הגיע".
  const [overrides, setOverrides] = useState<Record<number, string | null>>({});
  const [, startTransition] = useTransition();

  const withStatus = useMemo(() => {
    return lines.map((line) => {
      const manualStatus =
        line.lineId in overrides ? overrides[line.lineId] : line.manualStatus;
      return { ...line, manualStatus, status: lineStatus({ ...line, manualStatus }) };
    });
  }, [lines, overrides]);

  // The query already returns exactly one set (open or archived), so only the
  // search box and the status select filter here. Both are instant on a screen's
  // worth of rows and not worth a round-trip.
  const searched = useMemo(() => {
    const q = search.trim().toLowerCase();
    return withStatus.filter((line) => {
      if (!q) return true;
      return [
        line.customerName,
        line.orderNumber,
        line.pn,
        line.poNumber,
        line.supplier,
        line.bol,
      ].some((v) => v?.toLowerCase().includes(q));
    });
  }, [withStatus, search]);

  const filtered = useMemo(
    () =>
      statusFilter === "all" ? searched : searched.filter((line) => line.status === statusFilter),
    [searched, statusFilter],
  );

  // Per-status counts for the filter chips, over what the search box left — so a
  // chip says how many rows clicking it will show.
  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: searched.length };
    for (const line of searched) counts[line.status] = (counts[line.status] ?? 0) + 1;
    return counts;
  }, [searched]);

  const filteredValue = useMemo(
    () => filtered.reduce((sum, line) => sum + (lineValue(line) ?? 0), 0),
    [filtered],
  );

  const groups = useMemo(() => {
    const map = new Map<string, typeof filtered>();
    for (const line of filtered) {
      const list = map.get(line.customerName) ?? [];
      list.push(line);
      map.set(line.customerName, list);
    }
    // Query already sorts: customer asc, created_at desc within group.
    return Array.from(map.entries());
  }, [filtered]);

  function quickArrived(line: LineRow) {
    setOverrides((prev) => ({ ...prev, [line.lineId]: "הגיע" }));
    startTransition(async () => {
      const result = await setManualStatus(line.lineId, "הגיע");
      if (!result.ok) {
        setOverrides((prev) => ({ ...prev, [line.lineId]: line.manualStatus }));
        toast.error(result.error);
        return;
      }
      const previous = result.previous ?? null;
      toast.success(`סומן "הגיע": ${line.pn ?? line.orderNumber}`, {
        action: {
          label: "ביטול",
          onClick: () => {
            setOverrides((prev) => ({ ...prev, [line.lineId]: previous }));
            startTransition(async () => {
              await setManualStatus(line.lineId, previous);
              router.refresh();
            });
          },
        },
      });
      router.refresh();
    });
  }

  function confirmDelete() {
    if (!deleting) return;
    const line = deleting;
    setDeleting(null);
    startTransition(async () => {
      const result = await deleteLine(line.lineId);
      if (result.ok) toast.success(result.message);
      else toast.error(result.error);
      router.refresh();
    });
  }

  function toggleClosed(line: LineRow) {
    startTransition(async () => {
      const result = await setLineOpen(line.lineId, !line.isOpen);
      if (result.ok) toast.success(result.message);
      else toast.error(result.error);
      router.refresh();
    });
  }

  const actionsFor = (line: (typeof filtered)[number]) => ({
    line,
    onArrived: () => quickArrived(line),
    onEdit: () => setEditing(line),
    onToggleClosed: () => toggleClosed(line),
    onDelete: () => setDeleting(line),
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        icon={showArchived ? Archive : ClipboardList}
        title={showArchived ? "שורות בארכיון" : "הזמנות פתוחות"}
        description={
          showArchived
            ? "שורות שנסגרו — אפשר לפתוח שורה מחדש מתפריט הפעולות"
            : "כל השורות הפתוחות, מקובצות לפי לקוח, עם סטטוס האספקה של כל אחת"
        }
        actions={
          <>
            {/* Only on the live list. In the archive every line is closed, and a
                tracking number found for one would have nowhere useful to go. */}
            {!showArchived && <BolSyncButton configured={gmailConfigured} />}
            {/* In the URL, not in state: the server sends only the set being shown,
                and the view survives a refresh or a shared link. */}
            <Label
              className="flex h-9 cursor-pointer items-center gap-2 rounded-lg border bg-card px-3 text-sm font-normal text-muted-foreground shadow-xs/5 sm:h-8"
            >
              <Switch
                id="archived"
                checked={showArchived}
                onCheckedChange={(on) => router.push(on ? "/orders?archived=1" : "/orders")}
              />
              הצג ארכיון
            </Label>
          </>
        }
      >
        <StatGrid>
          <StatCard icon={ClipboardList} label="שורות פתוחות" value={formatNumber(stats.open)} />
          <StatCard icon={Users} label="לקוחות" value={formatNumber(stats.customers)} tone="info" />
          <StatCard
            icon={AlertTriangle}
            label="מאחרות"
            value={formatNumber(stats.late)}
            tone={stats.late > 0 ? "danger" : "muted"}
            hint={stats.late > 0 ? (statusFilter === "red" ? "לחיצה מבטלת את הסינון" : "לחיצה מסננת רק אותן") : "אין איחורים"}
            onClick={stats.late > 0 ? () => setStatusFilter(statusFilter === "red" ? "all" : "red") : undefined}
            active={statusFilter === "red"}
          />
          <StatCard
            icon={Wallet}
            label="שווי השורות המוצגות"
            value={formatILS(filteredValue)}
            hint={`${formatNumber(filtered.length)} שורות`}
            tone="success"
          />
        </StatGrid>
      </PageHeader>

      {/* Toolbar: search, then the status chips — they are the legend and the
          filter in one, each with the count it would show. */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <InputGroup className="lg:max-w-md">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            placeholder="חיפוש לקוח / מס' הזמנה / P/N / ספק / שטר מטען..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="חיפוש"
          />
          {search && (
            <InputGroupAddon align="inline-end">
              <Button variant="ghost" size="icon-xs" aria-label="ניקוי החיפוש" onClick={() => setSearch("")}>
                <X />
              </Button>
            </InputGroupAddon>
          )}
        </InputGroup>
        <div className="-mx-1 overflow-x-auto px-1 pb-1 lg:pb-0 scrollbar-thin">
          <SegmentedControl aria-label="סינון לפי סטטוס">
            {STATUS_FILTERS.map((f) => {
              const active = statusFilter === f.value;
              return (
                <SegmentedControlItem
                  key={f.value}
                  data-pressed={active ? "" : undefined}
                  aria-pressed={active}
                  onClick={() => setStatusFilter(f.value)}
                >
                  {f.value !== "all" && <StatusDot status={f.value as LineStatus} className="size-2 ring-0" />}
                  {f.label}
                  <span className="tabular-nums text-xs text-muted-foreground">
                    {statusCounts[f.value] ?? 0}
                  </span>
                </SegmentedControlItem>
              );
            })}
          </SegmentedControl>
        </div>
      </div>

      {groups.length === 0 ? (
        <Empty className="rounded-2xl border border-dashed bg-card/50 py-16">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              {lines.length > 0 ? <SearchX /> : showArchived ? <Archive /> : <ClipboardList />}
            </EmptyMedia>
            <EmptyTitle>
              {lines.length > 0 ? "אין תוצאות" : showArchived ? "הארכיון ריק" : "אין הזמנות פתוחות"}
            </EmptyTitle>
            <EmptyDescription>
              {lines.length > 0
                ? "לא נמצאו שורות מתאימות לחיפוש או לסינון."
                : showArchived
                  ? "אין שורות בארכיון. שורה שנסגרת מגיעה לכאן."
                  : "אין הזמנות פתוחות. אפשר לקלוט הזמנה חדשה במסך הקליטה."}
            </EmptyDescription>
          </EmptyHeader>
          {lines.length > 0 && (
            <EmptyContent>
              <Button
                variant="outline"
                onClick={() => {
                  setSearch("");
                  setStatusFilter("all");
                }}
              >
                ניקוי הסינון
              </Button>
            </EmptyContent>
          )}
        </Empty>
      ) : (
        <div className="flex flex-col gap-5">
          {groups.map(([customer, customerLines]) => {
            const total = customerLines.reduce((sum, line) => sum + (lineValue(line) ?? 0), 0);
            const late = customerLines.filter((line) => line.status === "red").length;
            return (
              <section
                key={customer}
                className="overflow-hidden rounded-2xl border bg-card shadow-xs/5"
                aria-label={customer}
              >
                <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-muted/40 px-4 py-3">
                  <span
                    aria-hidden
                    className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-sm font-semibold text-primary"
                  >
                    {customer.trim().charAt(0)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate font-semibold leading-tight">{customer}</h2>
                    {customerLines[0].customerNote && (
                      <p className="truncate text-xs text-muted-foreground">
                        {customerLines[0].customerNote}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {late > 0 && (
                      <Badge variant="error">
                        <AlertTriangle />
                        {late} מאחרות
                      </Badge>
                    )}
                    <Badge variant="outline" className="tabular-nums">
                      {customerLines.length} שורות
                    </Badge>
                    <span className="text-sm font-semibold tabular-nums" dir="ltr">
                      {formatILS(total)}
                    </span>
                  </div>
                </header>

                {/* Desktop table */}
                <div className="hidden md:block">
                  <Table>
                    <TableHeader className="bg-muted/20">
                      <TableRow className="hover:bg-transparent">
                        <TableHead className="w-10 ps-4" />
                        <TableHead>מס&apos; הזמנה</TableHead>
                        <TableHead>תאריך הזמנה</TableHead>
                        <TableHead>P/N</TableHead>
                        <TableHead className="text-end">כמות</TableHead>
                        <TableHead className="text-end">שווי</TableHead>
                        <TableHead>הזמנת רכש</TableHead>
                        <TableHead>ספק</TableHead>
                        <TableHead>שטר מטען</TableHead>
                        <TableHead>תאריך יעד</TableHead>
                        <TableHead className="w-px pe-4">
                          <span className="sr-only">פעולות</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {customerLines.map((line) => (
                        <TableRow
                          key={line.lineId}
                          className={cn("group/row", ROW_TINTS[line.status as LineStatus])}
                        >
                          <TableCell className="ps-4">
                            <Tooltip>
                              <TooltipTrigger render={<span className="inline-flex p-1" />}>
                                <StatusDot status={line.status as LineStatus} />
                              </TooltipTrigger>
                              <TooltipPopup>{STATUS_LABELS[line.status as LineStatus]}</TooltipPopup>
                            </Tooltip>
                          </TableCell>
                          <TableCell dir="ltr" className="text-end font-medium tabular-nums">
                            {line.orderNumber}
                          </TableCell>
                          <TableCell className="text-sm">
                            <ReceivedDate line={line} />
                          </TableCell>
                          <TableCell dir="ltr" className="text-end">
                            <span className="font-medium">{line.pn ?? "—"}</span>
                            {line.sku && (
                              <span className="mt-1 block text-xs text-muted-foreground">{line.sku}</span>
                            )}
                          </TableCell>
                          <TableCell dir="ltr" className="text-start tabular-nums">
                            {formatNumber(line.qty)}
                          </TableCell>
                          <TableCell dir="ltr" className="text-start font-medium tabular-nums">
                            {formatILS(lineValue(line))}
                          </TableCell>
                          <TableCell dir="ltr" className="text-end tabular-nums text-muted-foreground">
                            {line.poNumber ?? "—"}
                          </TableCell>
                          <TableCell>{line.supplier ?? <span className="text-muted-foreground">—</span>}</TableCell>
                          <TableCell>
                            {/* Whitespace counts as no BOL, same as lineStatus treats it.
                                The badge stays neutral on purpose: a tracking number is a
                                document, and only the carrier's "delivered" is good news. */}
                            {line.bol?.trim() ? (
                              <div className="flex flex-col items-start gap-1">
                                <span className="flex items-center gap-1">
                                  <Badge variant="outline" dir="ltr" className="max-w-32 truncate font-mono">
                                    {line.bol}
                                  </Badge>
                                  {line.bolSource === "auto" && (
                                    <Tooltip>
                                      <TooltipTrigger render={<span className="inline-flex" />}>
                                        <Bot className="size-3.5 shrink-0 text-info" />
                                      </TooltipTrigger>
                                      <TooltipPopup>מולא אוטומטית על ידי מעקב המשלוחים</TooltipPopup>
                                    </Tooltip>
                                  )}
                                </span>
                                {line.carrier && (
                                  <span className="text-xs text-muted-foreground">{line.carrier}</span>
                                )}
                                <LateDeliveryBadge line={line} />
                              </div>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </TableCell>
                          <TableCell dir="ltr" className="text-end tabular-nums">
                            {formatDate(line.contractDueDate)}
                          </TableCell>
                          <TableCell className="pe-4">
                            <LineActions {...actionsFor(line)} />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                {/* Mobile cards */}
                <ul className="divide-y md:hidden">
                  {customerLines.map((line) => (
                    <li
                      key={line.lineId}
                      className={cn("flex flex-col gap-2.5 px-4 py-3", ROW_TINTS[line.status as LineStatus])}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <StatusDot status={line.status as LineStatus} />
                          <span className="truncate font-medium" dir="ltr">
                            {line.pn ?? line.orderNumber}
                          </span>
                        </div>
                        <span className="text-sm font-semibold tabular-nums" dir="ltr">
                          {formatILS(lineValue(line))}
                        </span>
                      </div>
                      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <span>הזמנה: <bdi dir="ltr">{line.orderNumber}</bdi></span>
                        <span>כמות: <bdi dir="ltr">{formatNumber(line.qty)}</bdi></span>
                        <span>
                          נקלטה: <bdi dir="ltr">{formatDate(line.receivedDate)}</bdi>
                          {line.orderDate === null && " (לפי קליטה)"}
                        </span>
                        <span>יעד: <bdi dir="ltr">{formatDate(line.contractDueDate)}</bdi></span>
                        <span>ספק: {line.supplier ?? "—"}</span>
                        {line.poNumber && <span>רכש: <bdi dir="ltr">{line.poNumber}</bdi></span>}
                        {line.bol?.trim() && (
                          <span className="col-span-2">
                            שטר מטען: <bdi dir="ltr" className="font-mono">{line.bol}</bdi>
                            {line.carrier && ` · ${line.carrier}`}
                            {line.bolSource === "auto" && " · אוטומטי"}
                          </span>
                        )}
                        {line.deliveredAt && (
                          <span className="col-span-2 flex items-center gap-1.5">
                            נמסר: <bdi dir="ltr">{formatDate(line.deliveredAt)}</bdi>
                            <LateDeliveryBadge line={line} />
                          </span>
                        )}
                      </dl>
                      <LineActions {...actionsFor(line)} />
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      <LineEditSheet line={editing} onClose={() => setEditing(null)} />

      <AlertDialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <span className="mx-auto mb-1 flex size-11 items-center justify-center rounded-full bg-destructive/10 text-destructive sm:mx-0">
              <Trash2 className="size-5" />
            </span>
            <AlertDialogTitle>מחיקת שורה</AlertDialogTitle>
            <AlertDialogDescription>
              למחוק לצמיתות את השורה{" "}
              <bdi dir="ltr" className="font-medium text-foreground">
                {deleting?.pn ?? deleting?.orderNumber}
              </bdi>{" "}
              של {deleting?.customerName}? פעולה זו אינה הפיכה.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>ביטול</AlertDialogClose>
            <Button variant="destructive" onClick={confirmDelete}>
              <Trash2 />
              מחק לצמיתות
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}

/**
 * The row's actions: the everyday one ("הגיע") and edit stay in view; closing and
 * deleting — rarer, and one of them irreversible — live one click deeper.
 */
function LineActions({
  line,
  onArrived,
  onEdit,
  onToggleClosed,
  onDelete,
}: {
  line: LineRow & { manualStatus: string | null };
  onArrived: () => void;
  onEdit: () => void;
  onToggleClosed: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="flex items-center justify-end gap-1">
      {line.manualStatus !== "הגיע" && line.isOpen && (
        <Button
          size="xs"
          variant="outline"
          className="text-success-foreground hover:border-success/40 hover:bg-success/8"
          onClick={onArrived}
        >
          <Check />
          הגיע
        </Button>
      )}
      <Tooltip>
        <TooltipTrigger render={<Button size="icon-sm" variant="ghost" aria-label="עריכה" onClick={onEdit} />}>
          <Pencil />
        </TooltipTrigger>
        <TooltipPopup>עריכה</TooltipPopup>
      </Tooltip>
      <Menu>
        <MenuTrigger render={<Button size="icon-sm" variant="ghost" aria-label="פעולות נוספות" />}>
          <MoreHorizontal />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={onToggleClosed}>
            {line.isOpen ? <Archive /> : <ArchiveRestore />}
            {line.isOpen ? "סגור שורה (העבר לארכיון)" : "פתח מחדש"}
          </MenuItem>
          <MenuSeparator />
          <MenuItem variant="destructive" onClick={onDelete}>
            <Trash2 />
            מחק
          </MenuItem>
        </MenuPopup>
      </Menu>
    </div>
  );
}
