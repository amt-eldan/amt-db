import { NextRequest, NextResponse } from "next/server";
import { createSessionValue, secretEquals, SESSION_COOKIE } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { CALLBACK_PATH, completeGoogleLogin, GOOGLE_STATE_COOKIE } from "@/lib/google-auth";

/** Google sends the user back here with ?code&state (or ?error when they cancel). */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const fail = (error: string) => {
    const response = NextResponse.redirect(new URL(`/login?error=${error}`, request.url));
    response.cookies.delete({ name: GOOGLE_STATE_COOKIE, path: "/api/auth/google" });
    return response;
  };

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const expectedState = request.cookies.get(GOOGLE_STATE_COOKIE)?.value;
  if (url.searchParams.get("error")) return fail("google_cancelled");
  if (!code || !state || !expectedState || !secretEquals(state, expectedState)) {
    return fail("google_state");
  }

  const redirectUri = new URL(CALLBACK_PATH, url.origin).toString();
  const result = await completeGoogleLogin(code, redirectUri);
  if (!result.ok) {
    await audit("auth", null, "login_failed", { method: "google", reason: result.reason, email: result.email }, "anon");
    return fail(result.reason === "not_allowed" ? "google_not_allowed" : "google_failed");
  }

  await audit("auth", null, "login", { method: "google", email: result.email });
  const session = await createSessionValue(result.email);
  const response = NextResponse.redirect(new URL("/", request.url));
  response.cookies.delete({ name: GOOGLE_STATE_COOKIE, path: "/api/auth/google" });
  response.cookies.set(SESSION_COOKIE, session.value, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: session.maxAgeSeconds,
    path: "/",
  });
  return response;
}
