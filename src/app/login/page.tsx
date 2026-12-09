import { googleAuthEnabled } from "@/lib/google-auth";
import { LoginForm } from "./login-form";

const GOOGLE_ERRORS: Record<string, string> = {
  google_not_allowed: "חשבון ה-Google הזה לא מורשה להיכנס למערכת",
  google_cancelled: "הכניסה עם Google בוטלה",
  google_state: "הכניסה עם Google פגה — נסו שוב",
  google_failed: "הכניסה עם Google נכשלה — נסו שוב",
  google_off: "כניסה עם Google לא מוגדרת",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  return (
    <LoginForm
      passwordEnabled={!!process.env.APP_PASSWORD || !googleAuthEnabled()}
      googleEnabled={googleAuthEnabled()}
      googleError={error ? GOOGLE_ERRORS[error] : undefined}
    />
  );
}
