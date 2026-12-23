import type { LucideIcon } from "lucide-react";
import {
  LayoutDashboard,
  Users,
  UserCheck,
  Building2,
  Truck,
  Wallet,
  FileText,
  BarChart3,
  Banknote,
  Fuel,
  Receipt,
  PieChart,
  Settings,
  Home,
  UserCog,
  Upload,
  Route,
  RefreshCw,
  Handshake,
  Lock,
  Link2,
} from "lucide-react";

export type NavItem = {
  label: string;
  href: string;
  icon: LucideIcon;
};

export type NavGroup = {
  title: string;
  items: NavItem[];
};

export const navGroups: NavGroup[] = [
  {
    title: "الرئيسية",
    items: [{ label: "لوحة التحكم", href: "/dashboard", icon: LayoutDashboard }],
  },
  {
    title: "الإدارة",
    items: [
      { label: "السائقون", href: "/drivers", icon: Users },
      { label: "خطوط السير العامة", href: "/route-rates", icon: Route },
      { label: "الشركات", href: "/companies", icon: Building2 },
      { label: "الرحلات", href: "/trips", icon: Truck },
      { label: "استيراد رحلات (Excel)", href: "/trips/import", icon: Upload },
      { label: "مزامنة جوجل شيت", href: "/trips/sync", icon: RefreshCw },
      { label: "مزامنة أودو", href: "/trips/odoo", icon: RefreshCw },
      { label: "الرواتب", href: "/salaries", icon: Wallet },
      { label: "إيرادات العملاء", href: "/revenues", icon: Receipt },
      { label: "إقفال الشهر", href: "/month-close", icon: Lock },
      { label: "روابط السائقين", href: "/drivers/links", icon: Link2 },
      { label: "أسماء السائقين البديلة", href: "/drivers/aliases", icon: UserCheck },
      { label: "أسماء العملاء البديلة", href: "/companies/aliases", icon: Building2 },
      { label: "عقود الإيجار الشهري", href: "/rentals", icon: Home },
      { label: "وحدات السكن", href: "/rentals/housing", icon: Home },
    ],
  },
  {
    title: "الكشوفات",
    items: [
      { label: "كشف حساب السائق", href: "/statement", icon: FileText },
      { label: "كشف حساب الموردين", href: "/reports/external-drivers", icon: UserCog },
      { label: "الموردون وحساباتهم", href: "/vendors", icon: Handshake },
    ],
  },
  {
    title: "التقارير",
    items: [
      { label: "تقرير الرحلات", href: "/reports/trips", icon: Truck },
      { label: "تقرير السائقين", href: "/reports/drivers", icon: BarChart3 },
      { label: "كشف السائقين (أسماء ورواتب)", href: "/reports/drivers-list", icon: Users },
      { label: "ترتيب السائقين (رحلات وترب)", href: "/reports/drivers-ranking", icon: BarChart3 },
      { label: "تقرير الشركات", href: "/reports/companies", icon: BarChart3 },
      { label: "ربحية الرحلات", href: "/reports/profitability", icon: BarChart3 },
      { label: "كشف المستحقات الشهري", href: "/reports/monthly-dues", icon: Wallet },
      { label: "تقرير الترب", href: "/reports/driver-payments", icon: Banknote },
      { label: "تربات السائقين (بالسطر)", href: "/reports/trab-lines", icon: Banknote },
      { label: "ربح الرحلات الخارجية", href: "/reports/external-profit", icon: Handshake },
      { label: "ترب خطوط السير", href: "/reports/driver-rates", icon: Route },
      { label: "تقرير الديزل الشهري", href: "/reports/diesel-monthly", icon: Fuel },
      { label: "إيراد السائق/السيارة", href: "/reports/driver-income", icon: Wallet },
      { label: "بنود مصاريف السائقين", href: "/reports/driver-expenses", icon: Receipt },
      { label: "تقرير الديزل (بالرحلة)", href: "/reports/diesel", icon: Fuel },
      { label: "ربحية عقود الإيجار", href: "/rentals/report", icon: PieChart },
      { label: "التقرير المالي", href: "/reports/financial", icon: PieChart },
      { label: "قائمة الدخل (الفواتير)", href: "/reports/income-statement", icon: PieChart },
    ],
  },
  {
    title: "النظام",
    items: [
      { label: "السيارات", href: "/vehicles", icon: Truck },
      { label: "المصروفات", href: "/expenses", icon: Receipt },
      { label: "الإعدادات", href: "/settings", icon: Settings },
    ],
  },
];
