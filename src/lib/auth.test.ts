import { beforeAll, describe, expect, it } from "vitest";
import { createSessionValue, readSessionValue, verifySessionValue } from "./auth";

beforeAll(() => {
  process.env.SESSION_SECRET = "test-secret";
});

describe("session cookie", () => {
  it("round-trips a password session with no email", async () => {
    const { value } = await createSessionValue();
    expect(await readSessionValue(value)).toEqual({ email: null });
  });

  it("round-trips a Google session with its email", async () => {
    const { value } = await createSessionValue("dana@example.com");
    expect(await readSessionValue(value)).toEqual({ email: "dana@example.com" });
    expect(await verifySessionValue(value)).toBe(true);
  });

  it("rejects a tampered email or expiry", async () => {
    const { value } = await createSessionValue("dana@example.com");
    const [payload, sig] = [value.slice(0, value.indexOf(".")), value.slice(value.indexOf(".") + 1)];
    const forgedEmail = payload.replace(/~.*/, "~" + Buffer.from("eve@example.com").toString("base64url"));
    expect(await readSessionValue(`${forgedEmail}.${sig}`)).toBeNull();
    expect(await readSessionValue(`9999999999999.${sig}`)).toBeNull();
    expect(await readSessionValue(undefined)).toBeNull();
  });
});
