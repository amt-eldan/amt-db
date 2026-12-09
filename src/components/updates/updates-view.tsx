"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Banknote,
  Check,
  Clock,
  ExternalLink,
  Inbox,
  Mail,
  MailCheck,
  RotateCcw,
  Search,
  Ship,
} from "lucide-react";
import { toast } from "sonner";
import { setMailUpdateHandled } from "@/app/actions/mail-updates";
import { PageHeader } from "@/components/shell/page-header";
import { StatCard, type StatTone } from "@/components/shell/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardPanel } from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { MailUpdateRow } from "@/db/queries";
import { formatDate } from "@/lib/format";
import {
  gmailLink,
  isMailUpdateKind,
  MAIL_UPDATE_KINDS,
  MAIL_UPDATE_LABELS,
  type MailUpdateKind,
} from "@/lib/mail-updates";
import { normalizeTracking } from "@/lib/courier-match";
import { cn } from "@/lib/utils";

type KindFilter = MailUpdateKind | "all";

const KIND_BADGES: Record<MailUpdateKind, "info" | "error" | "warning"> = {
  bol: "info",
  delay: "error",
  payment_request: "warning",
};

const KIND_TONES: Record<KindFilter, StatTone> = {
  all: "default",
  bol: "info",
  delay: "danger",
  payment_request: "warning",
};

const KIND_ICONS: Record<KindFilter, React.ComponentType<{ className?: string }>> = {
  all: Inbox,
  bol: Ship,
  delay: Clock,
  payment_request: Banknote,
};

/** The coloured edge on a card, by kind — the type reads before the text does. */
const KIND_EDGE: Record<MailUpdateKind, string> = {
  bol: "after:bg-info",
  delay: "after:bg-destructive",
  payment_request: "after:bg-warning",
};

/**
 * What suppliers wrote about our purchase orders: shipping notices, delays and
 * payment requests, as the scheduled task read them from the orders mailbox.
 *
 * The screen is a to-do list. Every row stays "לטיפול" — and counted on the
 * dashboard — until someone marks it handled; handled rows are one switch away
 * for when the history matters.
 */
export function UpdatesView({
  updates,
  initialKind,
}: {
  updates: MailUpdateRow[];
  initialKind: KindFilter;
}) {
  const router = useRouter();
  const [kind, setKind] = useState<KindFilter>(initialKind);
  const [showHandled, setShowHandled] = useState(false);
  const [search, setSearch] = useState("");
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [, startTransition] = useTransition();

  const open = useMemo(() => updates.filter((u) => u.handledAt === null), [updates]);
  const counts = useMemo(() => {
    const c: Record<KindFilter, number> = { all: open.length, bol: 0, delay: 0, payment_request: 0 };
    for (const u of open) if (isMailUpdateKind(u.kind)) c[u.kind]++;
    return c;
  }, [open]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return updates.filter((u) => {
      if (!showHandled && u.handledAt !== null) return false;
      if (kind !== "all" && u.kind !== kind) return false;
      if (!q) return true;
      return [
        u.poNumber,
        u.subject,
        u.sender,
        u.quote,
        u.bol,
        u.supplier,
        ...u.lines.flatMap((l) => [l.orderNumber, l.customerName, l.pn]),
      ].some((v) => v?.toLowerCase().includes(q));
    });
  }, [updates, kind, showHandled, search]);

  function toggle(update: MailUpdateRow) {
    const handled = update.handledAt === null;
    setPendingId(update.id);
    startTransition(async () => {
      const result = await setMailUpdateHandled(update.id, handled);
      setPendingId(null);
      if (result.ok) {
        toast.success(result.message);
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        icon={Mail}
        title="עדכונים מהמייל"
        description={
          <>
            מה שהספקים כתבו על הזמנות הרכש — שטרי מטען, עיכובים באספקה ובקשות לתשלום. נקרא מתיבת
            ההזמנות על ידי המשימה המתוזמנת ונשאר כאן עד שמסמנים &quot;טופל&quot;.
          </>
        }
        actions={
          <div className="flex items-center gap-2 rounded-lg border bg-card px-3 py-1.5 text-sm shadow-xs/5">
            <Switch id="show-handled" checked={showHandled} onCheckedChange={setShowHandled} />
            <Label htmlFor="show-handled" className="cursor-pointer font-normal text-muted-foreground">
              כולל שטופלו
            </Label>
          </div>
        }
      >
        {/* Each tile is also the filter for its kind; the counts are what is
            still waiting, whatever the switch shows. */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" role="group" aria-label="סינון לפי סוג">
          {(["all", ...MAIL_UPDATE_KINDS] as KindFilter[]).map((k) => (
            <StatCard
              key={k}
              label={k === "all" ? "הכל" : MAIL_UPDATE_LABELS[k]}
              value={counts[k]}
              hint="ממתינים לטיפול"
              icon={KIND_ICONS[k]}
              tone={KIND_TONES[k]}
              active={kind === k}
              onClick={() => setKind(k)}
            />
          ))}
        </div>
      </PageHeader>

      <InputGroup className="max-w-xl">
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
        <InputGroupInput
          placeholder="חיפוש הזמנת רכש / ספק / לקוח / מס' הזמנה / נושא / שטר מטען..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="חיפוש עדכונים"
        />
      </InputGroup>

      {filtered.length === 0 ? (
        <Empty className="rounded-2xl border border-dashed py-14">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              {updates.length === 0 || showHandled ? <Inbox /> : <MailCheck />}
            </EmptyMedia>
            <EmptyTitle>
              {updates.length === 0 ? "אין עדיין עדכונים" : showHandled ? "אין תוצאות" : "הכל טופל"}
            </EmptyTitle>
            <EmptyDescription>
              {updates.length === 0
                ? "עוד לא התקבלו עדכונים. המשימה המתוזמנת מדווחת אותם בכל הרצה דרך הכלי mail_updates_submit."
                : showHandled
                  ? "אין עדכונים שמתאימים לסינון."
                  : "אין עדכונים שממתינים לטיפול."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="flex flex-col gap-3">
          {filtered.map((u) => (
            <UpdateCard
              key={u.id}
              update={u}
              busy={pendingId === u.id}
              onToggle={() => toggle(u)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function UpdateCard({
  update,
  busy,
  onToggle,
}: {
  update: MailUpdateRow;
  busy: boolean;
  onToggle: () => void;
}) {
  const kind = isMailUpdateKind(update.kind) ? update.kind : null;
  const link = gmailLink(update.threadId, update.messageId);
  const handled = update.handledAt !== null;
  const openLines = update.lines.filter((l) => l.isOpen);
  // For a bill of lading: which of the order's open lines now carry it.
  const bolKey = normalizeTracking(update.bol);
  const carrying = bolKey ? openLines.filter((l) => normalizeTracking(l.bol) === bolKey).length : 0;

  const KindIcon = kind ? KIND_ICONS[kind] : Mail;

  return (
    <Card
      className={cn(
        "overflow-hidden transition-opacity after:absolute after:inset-y-0 after:start-0 after:w-1",
        kind && KIND_EDGE[kind],
        handled && "opacity-60",
      )}
    >
      <CardPanel className="flex gap-4 p-4 ps-5 sm:p-5 sm:ps-6">
        <span className="hidden size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground sm:flex">
          <KindIcon className="size-4" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {kind && <Badge variant={KIND_BADGES[kind]}>{MAIL_UPDATE_LABELS[kind]}</Badge>}
            <span className="text-sm">
              הזמנת רכש <bdi dir="ltr" className="font-mono font-medium">{update.poNumber}</bdi>
            </span>
            {update.supplier && <span className="text-sm text-muted-foreground">· {update.supplier}</span>}
            {handled && (
              <Badge variant="success">
                <Check />
                טופל
              </Badge>
            )}
            <span className="ms-auto text-xs text-muted-foreground">
              <bdi dir="ltr" className="tabular-nums">{formatDate(update.receivedAt)}</bdi>
              {update.source === "sync" ? " · סנכרון" : ""}
            </span>
          </div>

          {update.subject && <p className="font-medium leading-snug">{update.subject}</p>}
          {update.quote && (
            <blockquote className="whitespace-pre-line rounded-lg border-s-2 border-primary/30 bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
              {update.quote}
            </blockquote>
          )}

          <dl className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
            {update.sender && (
              <div className="flex gap-1">
                <dt>מאת:</dt>
                <dd><bdi dir="ltr">{update.sender}</bdi></dd>
              </div>
            )}
            {update.bol && (
              <div className="flex gap-1">
                <dt>שטר מטען:</dt>
                <dd>
                  <bdi dir="ltr" className="font-mono text-foreground">{update.bol}</bdi>
                  {openLines.length > 0 &&
                    (carrying === openLines.length
                      ? " · נרשם על כל השורות הפתוחות"
                      : ` · נרשם על ${carrying} מתוך ${openLines.length} שורות פתוחות`)}
                </dd>
              </div>
            )}
            {update.newDate && (
              <div className="flex gap-1">
                <dt>מועד חדש:</dt>
                <dd><bdi dir="ltr" className="text-foreground tabular-nums">{formatDate(update.newDate)}</bdi></dd>
              </div>
            )}
            {update.lines.length > 0 && (
              <div className="flex gap-1">
                <dt>הזמנות:</dt>
                <dd>
                  {[...new Set(update.lines.map((l) => `${l.orderNumber} (${l.customerName})`))].join(", ")}
                </dd>
              </div>
            )}
          </dl>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              size="sm"
              variant={handled ? "ghost" : "outline"}
              loading={busy}
              disabled={busy}
              onClick={onToggle}
            >
              {handled ? <RotateCcw /> : <Check />}
              {handled ? "החזר לטיפול" : "טופל"}
            </Button>
            {link && (
              <Button
                size="sm"
                variant="ghost"
                className="text-muted-foreground"
                render={<a href={link} target="_blank" rel="noopener noreferrer" />}
              >
                <ExternalLink />
                פתח ב-Gmail
              </Button>
            )}
          </div>
        </div>
      </CardPanel>
    </Card>
  );
}
