import {
  Bike,
  CalendarRange,
  ClipboardList,
  Inbox,
  LayoutDashboard,
  Mail,
  ReceiptText,
  Truck,
  type LucideIcon,
} from "lucide-react";
import type { NavCounts } from "@/db/queries";

export type NavItem = {
  href: string;
  label: string;
  /** One line under the label in the command palette. */
  hint: string;
  icon: LucideIcon;
  /** Which "waiting for you" count, if any, shows as a badge beside the link. */
  badge?: keyof NavCounts;
};

export type NavGroup = { label: string; items: NavItem[] };

// The screens opened every day sit first; intake is the occasional task.
export const navGroups: NavGroup[] = [
  {
    label: "סקירה",
    items: [
      { href: "/", label: "דשבורד ניהול", hint: "צבר, רווח, מה דורש טיפול", icon: LayoutDashboard },
      { href: "/orders", label: "הזמנות פתוחות", hint: "השורות הפתוחות לפי לקוח", icon: ClipboardList },
      { href: "/monthly", label: "סיכום חודשי", hint: "רווחיות לפי חודש וייצוא", icon: CalendarRange },
    ],
  },
  {
    label: "תפעול",
    items: [
      { href: "/bol", label: "שטרי מטען", hint: "מספרי משלוח לכל שורה", icon: Truck },
      { href: "/updates", label: "עדכונים מהמייל", hint: "מה הספקים כתבו", icon: Mail, badge: "unhandledMail" },
      { href: "/intake", label: "קליטת הזמנה", hint: "טופס ידני והזמנות סרוקות", icon: Inbox, badge: "stagedOrders" },
    ],
  },
  {
    label: "כספים",
    items: [
      { href: "/invoices", label: "חשבוניות ספק", hint: "חשבוניות שהתקבלו", icon: ReceiptText },
      { href: "/courier", label: "חשבוניות בלדר", hint: "עלויות שילוח לפי שטר מטען", icon: Bike, badge: "stagedCourier" },
    ],
  },
];

export const navItems: NavItem[] = navGroups.flatMap((g) => g.items);

// "/" only matches itself; every other link also stays lit on its sub-pages.
export function isActive(pathname: string, href: string) {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function currentNavItem(pathname: string): NavItem | undefined {
  return navItems.find((item) => isActive(pathname, item.href));
}
