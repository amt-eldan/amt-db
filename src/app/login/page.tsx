"use client";

import { useActionState, useState } from "react";
import { Eye, EyeOff, LockKeyhole, ShieldCheck } from "lucide-react";
import { login } from "@/app/actions/auth";
import { BrandMark } from "@/components/shell/brand-mark";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";

export default function LoginPage() {
  const [state, formAction, pending] = useActionState(login, undefined);
  const [visible, setVisible] = useState(false);

  return (
    <main className="relative isolate flex min-h-svh flex-1 flex-col overflow-hidden bg-[#f6f8fc] dark:bg-[#0b1224]">
      {/* The backdrop: a broad tilted band in the brand gradient sweeping up
          from the bottom, with a fine dot grid over it. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        <svg
          className="absolute inset-x-0 bottom-0 h-[62%] w-full"
          viewBox="0 0 1440 560"
          preserveAspectRatio="none"
        >
          <defs>
            <linearGradient id="amt-band" x1="0" y1="1" x2="1" y2="0">
              <stop offset="0%" stopColor="#0b1e4f" />
              <stop offset="45%" stopColor="#1d4ed8" />
              <stop offset="80%" stopColor="#0891b2" />
              <stop offset="100%" stopColor="#22d3ee" />
            </linearGradient>
            <pattern id="amt-dots" width="18" height="18" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1" fill="white" fillOpacity="0.09" />
            </pattern>
          </defs>
          <path
            d="M0 210 C 0 170, 30 150, 70 142 L 1330 18 C 1395 12, 1440 40, 1440 95 L 1440 560 L 0 560 Z"
            fill="url(#amt-band)"
          />
          <path
            d="M0 210 C 0 170, 30 150, 70 142 L 1330 18 C 1395 12, 1440 40, 1440 95 L 1440 560 L 0 560 Z"
            fill="url(#amt-dots)"
          />
        </svg>
        <div className="absolute -bottom-40 start-1/3 size-[36rem] rounded-full bg-cyan-400/20 blur-3xl" />
      </div>

      <header className="flex items-center justify-between px-6 py-5 md:px-10">
        <div className="flex items-center gap-2.5">
          <BrandMark className="size-9" />
          <div className="leading-tight">
            <p className="font-heading text-lg font-bold tracking-wide text-[#0b1e4f] dark:text-white">AMT</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">Atrium Micro Technologies</p>
          </div>
        </div>
        <span className="hidden items-center gap-1.5 rounded-full border border-slate-200 bg-white/70 px-3 py-1 text-xs text-slate-600 backdrop-blur sm:inline-flex dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
          <ShieldCheck className="size-3.5 text-emerald-600" />
          מערכת פנימית
        </span>
      </header>

      <div className="flex flex-1 items-center justify-center px-4 pb-24 pt-6">
        <div className="w-full max-w-[400px] rounded-2xl border border-slate-200/80 bg-white p-8 shadow-[0_24px_60px_-20px_rgb(11_30_79/0.35)] dark:border-white/10 dark:bg-[#121a33]">
          <div className="mb-7 text-center">
            <h1 className="font-heading text-[28px] font-bold tracking-tight text-slate-900 dark:text-white">
              ברוכים השבים!
            </h1>
            <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
              כניסה למערכת מעקב ההזמנות
            </p>
          </div>

          <form action={formAction} className="flex flex-col gap-5">
            <Field>
              <FieldLabel htmlFor="password" className="text-slate-700 dark:text-slate-300">
                סיסמת מערכת
              </FieldLabel>
              <InputGroup className="h-11 sm:h-10">
                <InputGroupAddon>
                  <LockKeyhole className="text-slate-400" />
                </InputGroupAddon>
                <InputGroupInput
                  id="password"
                  name="password"
                  type={visible ? "text" : "password"}
                  autoFocus
                  required
                  dir="ltr"
                  autoComplete="current-password"
                  placeholder="••••••••"
                  aria-invalid={state?.error ? true : undefined}
                />
                <InputGroupAddon align="inline-end">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={visible ? "הסתרת הסיסמה" : "הצגת הסיסמה"}
                    onClick={() => setVisible((v) => !v)}
                  >
                    {visible ? <EyeOff /> : <Eye />}
                  </Button>
                </InputGroupAddon>
              </InputGroup>
            </Field>

            {state?.error && (
              <Alert variant="error">
                <AlertDescription>{state.error}</AlertDescription>
              </Alert>
            )}

            <Button
              type="submit"
              size="xl"
              loading={pending}
              className="w-full border-[#1d4ed8] bg-linear-to-l from-[#1d4ed8] to-[#2f5bea] text-white shadow-md shadow-blue-700/25 hover:from-[#1e40af] hover:to-[#1d4ed8]"
            >
              כניסה
            </Button>
          </form>
        </div>
      </div>

      <footer className="pb-5 text-center text-xs text-white/70">
        © {new Date().getFullYear()} Atrium Micro Technologies · גישה למורשים בלבד
      </footer>
    </main>
  );
}
