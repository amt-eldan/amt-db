"use client";

import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Row-level "ערוך" button, shared by the monthly ledger and the BOL page. */
export function EditButton({ onClick }: { onClick: () => void }) {
  return (
    <Button size="xs" variant="ghost" className="w-fit text-muted-foreground hover:text-foreground" onClick={onClick}>
      <Pencil />
      ערוך
    </Button>
  );
}
