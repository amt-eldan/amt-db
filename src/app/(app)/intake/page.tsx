import { FileScan, Inbox, PencilLine, Receipt } from "lucide-react";
import { getCustomers, getStagedOrders } from "@/db/queries";
import { IntakeForm } from "@/components/intake/intake-form";
import {
  StagedList,
  type InvalidStagedItem,
  type StagedItem,
} from "@/components/intake/staged-list";
import { UploadOrderButton } from "@/components/intake/upload-order-button";
import { UploadPurchaseOrderButton } from "@/components/intake/upload-purchase-order-button";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { stagedPayload, stagedWarnings } from "@/lib/validation";

export const dynamic = "force-dynamic";

export default async function IntakePage() {
  const [customers, staged] = await Promise.all([getCustomers(), getStagedOrders()]);

  const stagedItems: StagedItem[] = [];
  // Rows whose payload no longer parses used to be filtered out silently, which
  // left them sitting in the database invisible and unreviewable. They are listed
  // separately now so they can at least be seen and dismissed.
  const invalidStaged: InvalidStagedItem[] = [];

  for (const row of staged) {
    const parsed = stagedPayload.safeParse(row.payload);
    if (!parsed.success) {
      invalidStaged.push({
        id: row.id,
        createdAt: row.createdAt,
        reason: parsed.error.issues[0]?.message ?? "מבנה לא מזוהה",
      });
      continue;
    }
    // jsonb is not type-checked by the database, so re-validate on the way out —
    // and never let an odd warnings value cost us the whole card.
    const warnings = stagedWarnings.safeParse(row.warnings);
    stagedItems.push({
      id: row.id,
      createdAt: row.createdAt,
      payload: parsed.data,
      warnings: warnings.success ? warnings.data : [],
    });
  }

  const pendingCount = stagedItems.length + invalidStaged.length;

  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <PageHeader
        icon={Inbox}
        title="קליטת הזמנה"
        description="הזנה ידנית של הזמנת לקוח, אישור הזמנות שנסרקו אוטומטית, וקליטת מחירי קנייה מהזמנת רכש שלנו לספק."
      />

      {/* keepMounted: a half-typed form or an edited scanned order survives a
          look at another tab. */}
      <Tabs defaultValue="scanned" className="gap-5">
        <TabsList className="max-w-full overflow-x-auto">
          <TabsTab value="scanned">
            <FileScan />
            הזמנות סרוקות
            {pendingCount > 0 && (
              <Badge size="sm" className="ms-0.5 rounded-full">
                {pendingCount}
              </Badge>
            )}
          </TabsTab>
          <TabsTab value="manual">
            <PencilLine />
            הזנה ידנית
          </TabsTab>
          {/* The other direction: our order to a supplier, which is where the unit
              buy price lives. Kept on its own tab, apart from the customer-order
              upload, because reading one document with the other's extractor
              writes a cost as a revenue. */}
          <TabsTab value="purchase">
            <Receipt />
            הזמנת רכש לספק
          </TabsTab>
        </TabsList>

        <TabsPanel keepMounted value="scanned" className="flex flex-col gap-5">
          <UploadOrderButton />
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold">ממתינות לאישור</h2>
            <Badge variant="secondary" className="tabular-nums">{stagedItems.length}</Badge>
          </div>
          <StagedList items={stagedItems} invalid={invalidStaged} />
        </TabsPanel>

        <TabsPanel keepMounted value="manual">
          <IntakeForm customers={customers} />
        </TabsPanel>

        <TabsPanel keepMounted value="purchase">
          <UploadPurchaseOrderButton />
        </TabsPanel>
      </Tabs>
    </div>
  );
}
