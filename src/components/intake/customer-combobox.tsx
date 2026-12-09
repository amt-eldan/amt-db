"use client";

import { Check, UserPlus, Users } from "lucide-react";
import {
  Autocomplete,
  AutocompleteEmpty,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompletePopup,
} from "@/components/ui/autocomplete";
import type { Customer } from "@/db/schema";
import { cn } from "@/lib/utils";

/**
 * Pick an existing customer or type a new one. The input text *is* the value:
 * choosing a suggestion fills the name in, and a name that matches no customer
 * is kept as typed — the server creates the customer when the order is saved.
 */
export function CustomerCombobox({
  customers,
  value,
  onChange,
  id,
}: {
  customers: Customer[];
  value: string;
  onChange: (name: string) => void;
  id?: string;
}) {
  const trimmed = value.trim();
  const isNew = trimmed !== "" && !customers.some((c) => c.name === trimmed);

  return (
    <div className="flex w-full flex-col gap-1.5">
      <Autocomplete
        items={customers}
        value={value}
        onValueChange={(next) => onChange(next)}
        itemToStringValue={(c: Customer) => c.name}
      >
        <AutocompleteInput
          id={id}
          placeholder="חיפוש או לקוח חדש..."
          startAddon={<Users />}
          showTrigger
          className="w-full"
        />
        <AutocompletePopup>
          <AutocompleteEmpty>
            {trimmed ? (
              <span className="flex items-center justify-center gap-1.5">
                <UserPlus className="size-4" />
                יישמר כלקוח חדש: <b>{trimmed}</b>
              </span>
            ) : (
              "לא נמצא לקוח."
            )}
          </AutocompleteEmpty>
          <AutocompleteList>
            {(c: Customer) => (
              <AutocompleteItem key={c.id} value={c} className="gap-2">
                <Check className={cn("size-4 shrink-0", value === c.name ? "opacity-100" : "opacity-0")} />
                <span className="truncate">{c.name}</span>
                {c.note && <span className="ms-auto truncate text-xs text-muted-foreground">{c.note}</span>}
              </AutocompleteItem>
            )}
          </AutocompleteList>
        </AutocompletePopup>
      </Autocomplete>
      {isNew && (
        <p className="flex items-center gap-1 text-xs text-info-foreground">
          <UserPlus className="size-3.5" />
          לקוח חדש — ייווצר בשמירה
        </p>
      )}
    </div>
  );
}
