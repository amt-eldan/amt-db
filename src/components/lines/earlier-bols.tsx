import type { EarlierShipment } from "@/lib/shipments";
import { asShipmentStatus, SHIPMENT_STATUS_LABELS } from "@/lib/shipment-status";

/** The waybills before the current one, each with where it got to. Nothing when there are none. */
export function EarlierBols({ line }: { line: { earlierShipments: EarlierShipment[] | null } }) {
  const earlier = line.earlierShipments ?? [];
  if (earlier.length === 0) return null;
  return (
    <span className="flex flex-col items-start gap-0.5 text-xs text-muted-foreground">
      {[...earlier].reverse().map((s) => {
        const status = asShipmentStatus(s.shipmentStatus);
        return (
          <span key={s.bol} title="משלוח קודם">
            קודם: <bdi dir="ltr">{s.bol}</bdi>
            {status && ` · ${SHIPMENT_STATUS_LABELS[status]}`}
          </span>
        );
      })}
    </span>
  );
}
