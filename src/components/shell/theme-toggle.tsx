"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "@/components/ui/tooltip";

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme === "dark";
  // The theme is only known in the browser, so the label is the same on both
  // sides of hydration and the icons switch on the .dark class in CSS.
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label="החלפת ערכת צבעים"
            onClick={() => setTheme(dark ? "light" : "dark")}
          />
        }
      >
        <Sun className="hidden dark:block" />
        <Moon className="dark:hidden" />
      </TooltipTrigger>
      <TooltipPopup>מצב בהיר / כהה</TooltipPopup>
    </Tooltip>
  );
}
