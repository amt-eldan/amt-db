"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { updateCourierAllocations } from "@/app/actions/courier";
import { Split } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetPanel,
  SheetTitle,
} from "@/components/ui/sheet";
import type { CourierAllocationRow, CourierInvoiceRow } from "@/db/queries";
import type { CourierLineOption } from "@/lib/courier-match";
import type { CourierShipmentInput } from "@/lib/validation";
import { ShipmentAllocationTable } from "./shipment-allocation-table";

/**
 * Re-split an invoice that was already approved — a charge put on the wrong line
 * is the kind of mistake that only shows up when someone reads the monthly summary.
 * Saving recomputes the shipping cost of both the lines it adds and the lines it
 * drops, so no line keeps money this invoice no longer gives it.
 */
export function CourierAllocationsSheet({
  invoice,
  allocations,
  lines,
  onClose,
}: {
  invoice: CourierInvoiceRow | null;
  allocations: CourierAllocationRow[];
  lines: CourierLineOption[];
  onClose: () => void;
}) {
  return (
    <Sheet open={!!invoice} onOpenChange={(next) => !next && onClose()}>
      {/* "right" is the logical end: in RTL that is the physical left, away from the sidebar, as before. */}
      <SheetContent side="right" variant="inset" className="sm:max-w-4xl">
        {invoice && (
          <AllocationsForm
            key={invoice.id}
            invoice={invoice}
            allocations={allocations}
            lines={lines}
            onClose={onClose}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function AllocationsForm({
  invoice,
  allocations,
  lines,
  onClose,
}: {
  invoice: CourierInvoiceRow;
  allocations: CourierAllocationRow[];
  lines: CourierLineOption[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // The reviewed list kept with the invoice is the better starting point: it still
  // has the charges the document itemized, which the allocations table does not
  // store. Invoices approved before it was kept fall back to their allocations, so
  // re-splitting an old invoice works exactly as it did.
  const [shipments, setShipments] = useState<CourierShipmentInput[]>(() =>
    invoice.shipments.length > 0
      ? invoice.shipments
      : allocations.map((a) => ({
          bol: a.bol,
          reference: null,
          customsDeclaration: null,
          shipper: null,
          shipmentDate: null,
          description: a.description,
          amount: a.amount,
          charges: [],
          lineId: a.lineId,
          // An allocation is money already written against this line, which means a
          // human approved it. Reconstructing it as "manual" keeps that true — it is
          // not a fresh guess, and it must not start needing re-approval.
          matchedBy: "manual" as const,
        })),
  );

  function save() {
    startTransition(async () => {
      const result = await updateCourierAllocations({ invoiceId: invoice.id, shipments });
      if (result.ok) {
        toast.success(result.message);
        onClose();
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });
  }

  return (
    <>
      <SheetHeader>
        <span className="mb-1 flex size-10 items-center justify-center rounded-xl bg-primary/8 text-primary">
          <Split className="size-5" />
        </span>
        <SheetTitle>שיוך עלות משלוח</SheetTitle>
        <SheetDescription>
          {invoice.courier} · {invoice.invoiceNumber} — העלות שתירשם לשורות היא מה שמופיע כאן.
        </SheetDescription>
      </SheetHeader>

      <SheetPanel>
        <ShipmentAllocationTable
          shipments={shipments}
          lines={lines}
          invoiceAmount={invoice.amount}
          currency={invoice.currency}
          disabled={pending}
          onChange={setShipments}
        />
      </SheetPanel>

      <SheetFooter>
        <Button variant="ghost" onClick={onClose} disabled={pending}>
          ביטול
        </Button>
        <Button onClick={save} loading={pending}>
          שמור שיוך
        </Button>
      </SheetFooter>
    </>
  );
}
