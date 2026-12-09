"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowDownIcon, ArrowUpIcon, CornerDownLeftIcon, Moon, Search, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandCollection,
  CommandDialog,
  CommandDialogPopup,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
  CommandPanel,
} from "@/components/ui/command";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { navGroups } from "./nav";

type PaletteItem = {
  value: string;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
  run: () => void;
};
type PaletteGroup = { value: string; items: PaletteItem[] };

/** ⌘K / Ctrl+K: jump to any screen, or flip the theme, without the mouse. */
export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    document.addEventListener("keydown", down);
    return () => document.removeEventListener("keydown", down);
  }, []);

  const groups: PaletteGroup[] = [
    ...navGroups.map((g) => ({
      value: g.label,
      items: g.items.map((item) => ({
        value: item.href,
        label: item.label,
        hint: item.hint,
        icon: item.icon,
        run: () => router.push(item.href),
      })),
    })),
    {
      value: "תצוגה",
      items: [
        {
          value: "theme",
          label: resolvedTheme === "dark" ? "מצב בהיר" : "מצב כהה",
          hint: "החלפת ערכת הצבעים",
          icon: resolvedTheme === "dark" ? Sun : Moon,
          run: () => setTheme(resolvedTheme === "dark" ? "light" : "dark"),
        },
      ],
    },
  ];

  function choose(item: PaletteItem) {
    setOpen(false);
    item.run();
  }

  return (
    <>
      <Button
        variant="outline"
        className="h-8 w-full max-w-64 justify-start gap-2 px-2.5 text-muted-foreground font-normal max-sm:w-8 max-sm:px-0 max-sm:justify-center"
        onClick={() => setOpen(true)}
        aria-label="חיפוש וניווט מהיר"
      >
        <Search className="size-4" />
        <span className="flex-1 text-start max-sm:hidden">חיפוש מהיר...</span>
        <KbdGroup className="max-sm:hidden" dir="ltr">
          <Kbd>Ctrl</Kbd>
          <Kbd>K</Kbd>
        </KbdGroup>
      </Button>
      <CommandDialog open={open} onOpenChange={setOpen}>
        <CommandDialogPopup>
          <Command items={groups} itemToStringValue={(item: unknown) => (item as PaletteItem).label}>
            <CommandInput placeholder="לאן הולכים?" />
            <CommandPanel>
              <CommandEmpty>לא נמצא מסך מתאים.</CommandEmpty>
              <CommandList>
                {(group: PaletteGroup) => (
                  <CommandGroup key={group.value} items={group.items}>
                    <CommandGroupLabel>{group.value}</CommandGroupLabel>
                    <CommandCollection>
                      {(item: PaletteItem) => (
                        <CommandItem key={item.value} value={item} onClick={() => choose(item)}>
                          <item.icon className="size-4 text-muted-foreground" />
                          <span className="flex-1">{item.label}</span>
                          <span className="text-xs text-muted-foreground">{item.hint}</span>
                        </CommandItem>
                      )}
                    </CommandCollection>
                  </CommandGroup>
                )}
              </CommandList>
            </CommandPanel>
            <CommandFooter>
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-2">
                  <KbdGroup>
                    <Kbd><ArrowUpIcon /></Kbd>
                    <Kbd><ArrowDownIcon /></Kbd>
                  </KbdGroup>
                  <span>ניווט</span>
                </div>
                <div className="flex items-center gap-2">
                  <Kbd><CornerDownLeftIcon /></Kbd>
                  <span>פתיחה</span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Kbd>Esc</Kbd>
                <span>סגירה</span>
              </div>
            </CommandFooter>
          </Command>
        </CommandDialogPopup>
      </CommandDialog>
    </>
  );
}
