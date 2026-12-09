/**
 * Session auth for the UI. Two ways in, one session: the shared password
 * (APP_PASSWORD) and Google sign-in for allow-listed accounts (google-auth.ts).
 *
 * Session = signed httpOnly cookie: "<payload>.<hmacSha256>", where payload is
 * "<expiresAtMs>" (password login) or "<expiresAtMs>~<base64url email>" (Google).
 * The email is encoded because it contains dots, and the first dot splits the
 * payload from the signature. Cookies issued before Google sign-in existed are
 * the bare form and stay valid.
 * Uses Web Crypto so it runs in both Node and Edge (middleware) runtimes.
 */

export const SESSION_COOKIE = "amt_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function getSecret(): string {
  const secret = process.env.SESSION_SECRET || process.env.APP_PASSWORD;
  if (!secret) throw new Error("APP_PASSWORD is not set");
  return `amt-session:${secret}`;
}

/**
 * Length-checked constant-time string compare, for secrets.
 *
 * Hand-rolled on Web Crypto primitives rather than node:crypto.timingSafeEqual
 * because this module also runs in the proxy (Edge) runtime. Unequal lengths
 * return early — that leaks length, which for a fixed-width HMAC signature is
 * nothing, and for the shared password is not worth padding around.
 */
export function secretEquals(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  let diff = 0;
  for (let i = 0; i < ea.length; i++) diff |= ea[i] ^ eb[i];
  return diff === 0;
}

async function hmac(payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(getSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function checkPassword(password: string): boolean {
  const expected = process.env.APP_PASSWORD;
  return !!expected && secretEquals(password, expected);
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): string | null {
  try {
    const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

/** Who a valid session belongs to: a Google email, or null for the shared password. */
export type Session = { email: string | null };

/** Returns the cookie value for a fresh session; pass the email for a Google login. */
export async function createSessionValue(
  email?: string,
): Promise<{ value: string; maxAgeSeconds: number }> {
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const payload = email ? `${expiresAt}~${toBase64Url(email)}` : String(expiresAt);
  return {
    value: `${payload}.${await hmac(payload)}`,
    maxAgeSeconds: SESSION_TTL_MS / 1000,
  };
}

export async function readSessionValue(cookieValue: string | undefined): Promise<Session | null> {
  if (!cookieValue) return null;
  const dot = cookieValue.indexOf(".");
  if (dot < 0) return null;
  const payload = cookieValue.slice(0, dot);
  const sig = cookieValue.slice(dot + 1);
  if (!secretEquals(sig, await hmac(payload))) return null;

  const tilde = payload.indexOf("~");
  const expPart = tilde < 0 ? payload : payload.slice(0, tilde);
  if (!/^\d+$/.test(expPart) || Number(expPart) < Date.now()) return null;
  if (tilde < 0) return { email: null };
  const email = fromBase64Url(payload.slice(tilde + 1));
  return email ? { email } : null;
}

export async function verifySessionValue(cookieValue: string | undefined): Promise<boolean> {
  return (await readSessionValue(cookieValue)) !== null;
}
