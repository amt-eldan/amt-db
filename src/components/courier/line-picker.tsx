"use client";

import { useMemo, useState } from "react";
import { ChevronsUpDown, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxPrimitive,
} from "@/components/ui/combobox";
import type { CourierLineOption } from "@/lib/courier-match";
import { formatILS } from "@/lib/format";
import { cn } from "@/lib/utils";

/** One option in the list: a line, or the explicit "no line" choice. */
type Option = {
  /** null is "ללא שיוך". */
  lineId: number | null;
  /** Everything the option can be found by, joined. */
  search: string;
  line: CourierLineOption | null;
};

const NO_LINE: Option = { lineId: null, search: "__none__", line: null };

// Tracking numbers get retyped with spaces and dashes; match on the stripped form
// too so "1z999 aa1" still finds "1Z999AA1".
const strip = (s: string) => s.replace(/[^a-z0-9֐-׿]/g, "");

function matches(option: Option, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const stripped = strip(needle);
  const haystack = option.search.toLowerCase();
  if (haystack.includes(needle)) return true;
  return Boolean(stripped) && strip(haystack).includes(stripped);
}

/**
 * Which order line a courier charge belongs to. Searchable on everything that
 * appears on a courier invoice — tracking number, PO, order number — so the
 * reviewer can paste what the document says instead of hunting for the row.
 */
export function LinePicker({
  lines,
  value,
  onChange,
}: {
  lines: CourierLineOption[];
  value: number | null;
  onChange: (lineId: number | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = value === null ? null : lines.find((l) => l.lineId === value) ?? null;

  const options = useMemo<Option[]>(
    () => [
      NO_LINE,
      ...lines.map((line) => ({
        lineId: line.lineId,
        line,
        search: [
          line.orderNumber,
          line.pn,
          line.bol,
          line.poNumber,
          line.customerName,
          String(line.lineId),
        ]
          .filter(Boolean)
          .join(" "),
      })),
    ],
    [lines],
  );
  const current = options.find((o) => o.lineId === value) ?? (value === null ? NO_LINE : null);

  return (
    <Combobox<Option>
      items={options}
      open={open}
      onOpenChange={setOpen}
      value={current}
      onValueChange={(option) => {
        if (option) onChange(option.lineId);
        setOpen(false);
      }}
      isItemEqualToValue={(a, b) => a.lineId === b.lineId}
      itemToStringLabel={(o) => o.search}
      filter={(option, query) => matches(option, query)}
    >
      <ComboboxPrimitive.Trigger
        render={
          <Button
            variant="outline"
            size="sm"
            className="h-8 w-full justify-between px-2 font-normal sm:h-8"
          />
        }
      >
        <span className={cn("truncate", !selected && "text-muted-foreground")}>
          {selected ? (
            <>
              <bdi dir="ltr" className="font-medium">{selected.orderNumber}</bdi>
              {selected.pn && (
                <>
                  {" · "}
                  <bdi dir="ltr">{selected.pn}</bdi>
                </>
              )}
            </>
          ) : value === null ? (
            "בחר שורה..."
          ) : (
            `שורה ${value} (לא נמצאה)`
          )}
        </span>
        <ChevronsUpDown className="size-3.5 shrink-0 opacity-50" />
      </ComboboxPrimitive.Trigger>
      <ComboboxPopup className="w-(--anchor-width) min-w-80" aria-label="בחירת שורה">
        <div className="border-b p-2">
          <ComboboxInput
            showTrigger={false}
            size="sm"
            startAddon={<Search />}
            placeholder="חיפוש לפי הזמנה / P/N / שטר מטען / רכש..."
          />
        </div>
        <ComboboxEmpty>לא נמצאה שורה.</ComboboxEmpty>
        <ComboboxList>
          {(option: Option) =>
            option.line === null ? (
              <ComboboxItem
                key="none"
                value={option}
                // Picking "no line" again is still a decision (the row becomes
                // manual), so it must reach onChange even when nothing changes.
                onClick={() => {
                  onChange(null);
                  setOpen(false);
                }}
              >
                <span className="text-muted-foreground">ללא שיוך</span>
              </ComboboxItem>
            ) : (
              <ComboboxItem key={option.line.lineId} value={option}>
                <div className="flex min-w-0 flex-col py-0.5">
                  <span className="truncate">
                    <bdi dir="ltr" className="font-medium">{option.line.orderNumber}</bdi>
                    {option.line.pn && (
                      <>
                        {" · "}
                        <bdi dir="ltr">{option.line.pn}</bdi>
                      </>
                    )}
                    {!option.line.isOpen && (
                      <span className="text-muted-foreground"> · בארכיון</span>
                    )}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    {option.line.customerName}
                    {option.line.bol && (
                      <>
                        {" · "}
                        <bdi dir="ltr">{option.line.bol}</bdi>
                      </>
                    )}
                    {option.line.shippingCost &&
                      ` · משלוח: ${formatILS(option.line.shippingCost)}`}
                  </span>
                </div>
              </ComboboxItem>
            )
          }
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}
