import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OrderLine } from "@/db/schema";
import { bolCorrectionInput } from "./validation";

const { rows, applyLineFields, revalidatePath } = vi.hoisted(() => ({
  rows: new Map<number, unknown>(),
  applyLineFields: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("drizzle-orm", () => ({ inArray: (_c: unknown, ids: number[]) => ({ ids }) }));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("./line-fields", () => ({ applyLineFields }));
vi.mock("@/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: ({ ids }: { ids: number[] }) =>
          Promise.resolve(ids.filter((id) => rows.has(id)).map((id) => rows.get(id))),
      }),
    }),
  },
}));

const { correctBols } = await import("./bol-correct");

const line = (over: Partial<OrderLine> = {}) =>
  ({ id: 499, bol: "1111111111", carrier: "DHL", isOpen: true, shipmentStatus: "in_transit", ...over }) as OrderLine;

const corr = (over: Record<string, unknown> = {}) =>
  bolCorrectionInput.parse({
    lineId: 499,
    currentBol: "1111111111",
    newBol: "8032275333",
    requestedBy: "Eldan",
    reason: "wrong AWB",
    ...over,
  });

beforeEach(() => {
  rows.clear();
  applyLineFields.mockClear();
  revalidatePath.mockClear();
});

describe("correctBols", () => {
  it("replaces the bol, clears the old tracking state and audits who and why", async () => {
    rows.set(499, line());
    const s = await correctBols([corr()]);
    expect(s.corrected).toBe(1);
    const [, fields, provenance, actor] = applyLineFields.mock.calls[0];
    expect(fields).toMatchObject({ bol: "8032275333", bolSource: "manual", shipmentStatus: null });
    expect(provenance).toMatchObject({ requestedBy: "Eldan", reason: "wrong AWB", correction: true });
    expect(actor).toBe("agent:bol-correct");
    expect(revalidatePath).toHaveBeenCalled();
  });

  it("refuses when currentBol does not match what the line holds", async () => {
    rows.set(499, line({ bol: "9999" }));
    const s = await correctBols([corr()]);
    expect(s.skipped).toBe(1);
    expect(applyLineFields).not.toHaveBeenCalled();
  });

  it("clears the bol when newBol is empty", async () => {
    rows.set(499, line());
    await correctBols([corr({ newBol: "" })]);
    expect(applyLineFields.mock.calls[0][1]).toMatchObject({ bol: null, bolSource: null, carrier: null });
  });

  it("skips closed and missing lines, and reports a no-op as unchanged", async () => {
    rows.set(499, line({ isOpen: false }));
    rows.set(500, line({ id: 500 }));
    const s = await correctBols([
      corr(),
      corr({ lineId: 501 }),
      corr({ lineId: 500, newBol: "1111111111" }),
    ]);
    expect(s).toMatchObject({ corrected: 0, skipped: 2, unchanged: 1 });
  });
});
