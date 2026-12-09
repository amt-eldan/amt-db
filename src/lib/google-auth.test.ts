import { describe, expect, it } from "vitest";
import { decodeJwtPayload, isEmailAllowed, parseAllowList } from "./google-auth";

describe("Google sign-in allow-list", () => {
  const list = parseAllowList(" Dana@Example.com, @atrium-mt.com ;other@gmail.com\n");

  it("parses addresses and whole domains, case-insensitively", () => {
    expect(list).toEqual(["dana@example.com", "@atrium-mt.com", "other@gmail.com"]);
  });

  it("admits listed addresses and anyone on a listed domain", () => {
    expect(isEmailAllowed("dana@example.com", list)).toBe(true);
    expect(isEmailAllowed("DANA@EXAMPLE.COM", list)).toBe(true);
    expect(isEmailAllowed("anyone@atrium-mt.com", list)).toBe(true);
  });

  it("refuses everyone else, including look-alike domains", () => {
    expect(isEmailAllowed("eve@example.com", list)).toBe(false);
    expect(isEmailAllowed("x@evil-atrium-mt.com", list)).toBe(false);
    expect(isEmailAllowed("x@atrium-mt.com.evil.io", list)).toBe(false);
    expect(isEmailAllowed("not-an-email", list)).toBe(false);
    expect(isEmailAllowed("dana@example.com", [])).toBe(false);
  });
});

describe("decodeJwtPayload", () => {
  it("reads the claims segment and rejects garbage", () => {
    const payload = Buffer.from(JSON.stringify({ email: "a@b.co" })).toString("base64url");
    expect(decodeJwtPayload(`h.${payload}.s`)).toEqual({ email: "a@b.co" });
    expect(decodeJwtPayload("nope")).toBeNull();
    expect(decodeJwtPayload(undefined)).toBeNull();
  });
});
