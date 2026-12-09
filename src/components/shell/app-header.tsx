"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { CommandPalette } from "./command-palette";
import { currentNavItem, navGroups } from "./nav";
import { ThemeToggle } from "./theme-toggle";

export function AppHeader() {
  const pathname = usePathname();
  const item = currentNavItem(pathname);
  const group = item && navGroups.find((g) => g.items.includes(item));

  return (
    <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-background/80 px-3 backdrop-blur-md supports-[backdrop-filter]:bg-background/65 md:rounded-t-xl md:px-4">
      <SidebarTrigger className="-ms-1 size-8 rtl:[&_svg]:-scale-x-100" />
      <Separator orientation="vertical" className="me-1 h-5 self-center" />
      <Breadcrumb className="min-w-0">
        <BreadcrumbList>
          {group && item?.href !== "/" && (
            <>
              <BreadcrumbItem className="max-sm:hidden">
                <BreadcrumbLink render={<Link href="/" />}>{group.label}</BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator className="max-sm:hidden rtl:[&_svg]:-scale-x-100" />
            </>
          )}
          <BreadcrumbItem>
            <BreadcrumbPage className="truncate font-medium">{item?.label ?? "AMT"}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      <div className="ms-auto flex flex-1 items-center justify-end gap-1.5">
        <CommandPalette />
        <ThemeToggle />
      </div>
    </header>
  );
}
