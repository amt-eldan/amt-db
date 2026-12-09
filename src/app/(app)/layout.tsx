import { cookies } from "next/headers";
import { getNavCounts, type NavCounts } from "@/db/queries";
import { AppHeader } from "@/components/shell/app-header";
import { AppSidebar } from "@/components/shell/app-sidebar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies();
  const defaultOpen = cookieStore.get("sidebar_state")?.value !== "false";
  // Badges are a nicety: if the counts can't be read the navigation still works,
  // and the page itself will show the real error.
  const counts: NavCounts | null = await getNavCounts().catch(() => null);

  return (
    <SidebarProvider defaultOpen={defaultOpen}>
      <AppSidebar counts={counts} />
      <SidebarInset className="min-w-0 md:border md:border-black/5 dark:md:border-white/5">
        <AppHeader />
        <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-6 md:px-8 md:py-8">{children}</main>
      </SidebarInset>
    </SidebarProvider>
  );
}
