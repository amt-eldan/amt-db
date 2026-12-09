"use client";

import { useActionState } from "react";
import { login } from "@/app/actions/auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";

type Props = {
  passwordEnabled: boolean;
  googleEnabled: boolean;
  /** Message for a failed Google round trip, passed back on /login?error=. */
  googleError?: string;
};

export function LoginForm({ passwordEnabled, googleEnabled, googleError }: Props) {
  const [state, formAction, pending] = useActionState(login, undefined);

  return (
    <main className="flex flex-1 items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl">AMT — מעקב הזמנות</CardTitle>
          <CardDescription>
            {googleEnabled && passwordEnabled
              ? "כניסה עם חשבון Google או עם סיסמת המערכת"
              : googleEnabled
                ? "כניסה עם חשבון Google"
                : "יש להזין את סיסמת המערכת"}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {googleEnabled && (
            <Button asChild variant="outline">
              {/* A plain link, not client navigation: the route redirects off-site to Google. */}
              <a href="/api/auth/google">כניסה עם Google</a>
            </Button>
          )}
          {googleError && <p className="text-sm text-destructive">{googleError}</p>}
          {googleEnabled && passwordEnabled && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Separator className="flex-1" />
              או
              <Separator className="flex-1" />
            </div>
          )}
          {passwordEnabled && (
          <form action={formAction} className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="password">סיסמה</Label>
              <Input
                id="password"
                name="password"
                type="password"
                autoFocus={!googleEnabled}
                required
                dir="ltr"
              />
            </div>
            {state?.error && (
              <p className="text-sm text-destructive">{state.error}</p>
            )}
            <Button type="submit" disabled={pending}>
              {pending ? "מתחבר..." : "כניסה"}
            </Button>
          </form>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
