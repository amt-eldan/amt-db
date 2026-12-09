/**
 * Google sign-in (OpenID Connect authorization-code flow), without a library:
 * redirect to Google, take the code back on /api/auth/google/callback, swap it
 * for an ID token server-to-server, and let in only allow-listed accounts.
 *
 * Off unless GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_ALLOWED_EMAILS are
 * all set. The allow-list is required on purpose: without it "sign in with
 * Google" would admit every Google account in the world.
 */

const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

/** Short-lived cookie holding the anti-CSRF state between the redirect and the callback. */
export const GOOGLE_STATE_COOKIE = "amt_google_state";
export const CALLBACK_PATH = "/api/auth/google/callback";

/**
 * GOOGLE_ALLOWED_EMAILS: comma/space-separated. An entry is a full address
 * (dana@example.com) or a whole domain written as @example.com.
 */
export function parseAllowList(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(/[\s,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export function isEmailAllowed(email: string, allowList: string[]): boolean {
  const e = email.trim().toLowerCase();
  const at = e.lastIndexOf("@");
  if (at <= 0) return false;
  const domain = e.slice(at); // "@example.com"
  return allowList.some((entry) => (entry.startsWith("@") ? entry === domain : entry === e));
}

function config() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const allowList = parseAllowList(process.env.GOOGLE_ALLOWED_EMAILS);
  if (!clientId || !clientSecret || allowList.length === 0) return null;
  return { clientId, clientSecret, allowList };
}

export function googleAuthEnabled(): boolean {
  return config() !== null;
}

export function randomState(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function googleAuthUrl(redirectUri: string, state: string): string {
  const cfg = config();
  if (!cfg) throw new Error("Google sign-in is not configured");
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email",
    state,
    prompt: "select_account",
  });
  return `${AUTH_ENDPOINT}?${params}`;
}

export type GoogleLoginResult =
  | { ok: true; email: string }
  | { ok: false; reason: "not_configured" | "exchange_failed" | "invalid_token" | "not_allowed"; email?: string };

/**
 * Swap the code for an ID token and decide whether its owner may sign in.
 *
 * The ID token's signature is not checked: it comes straight from Google's
 * token endpoint over TLS in exchange for our client secret, which is the case
 * where OpenID Connect Core §3.1.3.7 lets the client skip it. The claims are
 * still checked.
 */
export async function completeGoogleLogin(code: string, redirectUri: string): Promise<GoogleLoginResult> {
  const cfg = config();
  if (!cfg) return { ok: false, reason: "not_configured" };

  let idToken: string | undefined;
  try {
    const res = await fetch(TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });
    if (!res.ok) return { ok: false, reason: "exchange_failed" };
    idToken = ((await res.json()) as { id_token?: string }).id_token;
  } catch {
    return { ok: false, reason: "exchange_failed" };
  }

  const claims = decodeJwtPayload(idToken);
  if (
    !claims ||
    !ISSUERS.has(String(claims.iss)) ||
    claims.aud !== cfg.clientId ||
    typeof claims.exp !== "number" ||
    claims.exp * 1000 < Date.now() ||
    typeof claims.email !== "string" ||
    claims.email_verified !== true
  ) {
    return { ok: false, reason: "invalid_token" };
  }

  const email = claims.email.toLowerCase();
  if (!isEmailAllowed(email, cfg.allowList)) return { ok: false, reason: "not_allowed", email };
  return { ok: true, email };
}

export function decodeJwtPayload(token: string | undefined): Record<string, unknown> | null {
  const part = token?.split(".")[1];
  if (!part) return null;
  try {
    const bin = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
    const json = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    const value: unknown = JSON.parse(json);
    return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
