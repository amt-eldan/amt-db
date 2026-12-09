import type { Metadata } from "next";
import { Heebo } from "next/font/google";
import { DirectionProvider } from "@base-ui/react/direction-provider";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

const heebo = Heebo({
  variable: "--font-heebo",
  subsets: ["hebrew", "latin"],
});

export const metadata: Metadata = {
  title: "AMT — מעקב הזמנות",
  description: "מערכת ניהול הזמנות של Atrium Micro Technologies",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="he" dir="rtl" className={`${heebo.variable} h-full antialiased`} suppressHydrationWarning>
      <body className="min-h-full flex flex-col font-sans">
        <ThemeProvider>
          <DirectionProvider direction="rtl">
            {/* isolate: Base UI portals stack above the app without z-index wars */}
            <div className="root isolate flex flex-1 flex-col">{children}</div>
            <Toaster position="top-center" />
          </DirectionProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
