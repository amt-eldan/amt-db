import { NextRequest, NextResponse } from "next/server";
import {
  CALLBACK_PATH,
  GOOGLE_STATE_COOKIE,
  googleAuthEnabled,
  googleAuthUrl,
  randomState,
} from "@/lib/google-auth";

/** "Sign in with Google": remember a random state, then hand off to Google. */
export async function GET(request: NextRequest) {
  if (!googleAuthEnabled()) {
    return NextResponse.redirect(new URL("/login?error=google_off", request.url));
  }
  const state = randomState();
  const redirectUri = new URL(CALLBACK_PATH, request.nextUrl.origin).toString();
  const response = NextResponse.redirect(googleAuthUrl(redirectUri, state));
  response.cookies.set(GOOGLE_STATE_COOKIE, state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax", // sent on Google's top-level redirect back to us
    maxAge: 10 * 60,
    path: "/api/auth/google",
  });
  return response;
}
