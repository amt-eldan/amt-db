"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogOut } from "lucide-react";
import { logout } from "@/app/actions/auth";
import type { NavCounts } from "@/db/queries";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { BrandMark } from "./brand-mark";
import { isActive, navGroups } from "./nav";

export function AppSidebar({ counts }: { counts: NavCounts | null }) {
  const pathname = usePathname();
  const { isMobile, setOpenMobile } = useSidebar();

  return (
    <Sidebar collapsible="icon" variant="inset">
      <SidebarHeader className="pb-3">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              className="hover:bg-transparent active:bg-transparent"
              render={<Link href="/" />}
            >
              <BrandMark />
              <span className="grid flex-1 text-start leading-tight">
                <span className="font-semibold text-white tracking-wide">AMT</span>
                <span className="text-xs text-sidebar-foreground/60">מעקב הזמנות</span>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        {navGroups.map((group) => (
          <SidebarGroup key={group.label}>
            <SidebarGroupLabel className="text-sidebar-foreground/45 text-[11px] font-medium tracking-wide">
              {group.label}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => {
                  const active = isActive(pathname, item.href);
                  const count = item.badge && counts ? counts[item.badge] : 0;
                  return (
                    <SidebarMenuItem key={item.href}>
                      <SidebarMenuButton
                        isActive={active}
                        tooltip={{ children: item.label, side: "inline-end" }}
                        aria-current={active ? "page" : undefined}
                        className="h-9 text-sidebar-foreground/80 data-[active=true]:bg-white/10 data-[active=true]:text-white data-[active=true]:shadow-[inset_0_1px_0_0_rgb(255_255_255/0.06)] [&>svg]:opacity-70 data-[active=true]:[&>svg]:text-sidebar-primary data-[active=true]:[&>svg]:opacity-100"
                        render={
                          <Link
                            href={item.href}
                            onClick={() => isMobile && setOpenMobile(false)}
                          />
                        }
                      >
                        <item.icon />
                        <span>{item.label}</span>
                      </SidebarMenuButton>
                      {count > 0 && (
                        <SidebarMenuBadge className="rounded-full bg-sidebar-primary/90 px-1.5 text-[11px] text-white peer-data-[active=true]/menu-button:text-white">
                          {count}
                        </SidebarMenuBadge>
                      )}
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter>
        <form action={logout}>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                tooltip={{ children: "יציאה", side: "inline-end" }}
                className="text-sidebar-foreground/60"
                render={<button type="submit" />}
              >
                <LogOut />
                <span>יציאה</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </form>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
