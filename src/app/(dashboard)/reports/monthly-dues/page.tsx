import { createClient } from "@/lib/supabase/server";
import {
  MonthlyDuesView,
  type SalaryDueRow,
  type TrabDueRow,
} from "@/components/reports/MonthlyDuesView";
import { ErrorBanner } from "@/components/ui/ErrorBanner";
import { ReviewedByFooter } from "@/components/ui/ReviewedByFooter";

// كشف المستحقات الشهري (0072) — الرواتب والتربات في شاشة واحدة وبابين
// منفصلين، لأن الراتب يُصرف في موعده والتربات عند التصفية.

export default async function MonthlyDuesPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; month?: string; arrearsFrom?: string }>;
}) {
  const params = await searchParams;
  const now = new Date();
  const year = Number(params.year) || now.getFullYear();
  const month = Number(params.month) || now.getMonth() + 1;
  // بداية احتساب المتأخرات — الفارغ يعني كل الشهور
  const arrearsFrom = /^\d{4}-\d{2}$/.test(params.arrearsFrom ?? "")
    ? `${params.arrearsFrom}-01`
    : null;

  const from = new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10);
  const to = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);

  const supabase = await createClient();

  const [{ data: salaries, error: salaryError }, { data: trabs, error: trabError }, { data: settings }] =
    await Promise.all([
      supabase.rpc("fn_monthly_salary_dues", {
        p_year: year,
        p_month: month,
        p_arrears_from: arrearsFrom,
      }),
      supabase.rpc("fn_monthly_trab_dues", { p_from: from, p_to: to }),
      supabase.from("settings").select("org_name, currency_symbol, reviewed_by").single(),
    ]);

  return (
    <div className="flex flex-col gap-6">
      <div className="print:hidden">
        <h1 className="text-xl font-bold text-zinc-900">كشف المستحقات الشهري</h1>
        <p className="text-sm text-zinc-500">
          الرواتب ومتأخراتها في كشف، وتربات الشهر في كشف — ومعهما الإجمالي الكلي
          لكل سائق
        </p>
      </div>

      <ErrorBanner
        error={salaryError ?? trabError}
        hint="تأكد من تشغيل ملفَي SQL رقم 0072 و0073 (كشف المستحقات وتفصيل المتأخرات)."
      />

      <MonthlyDuesView
        salaries={(salaries ?? []) as SalaryDueRow[]}
        trabs={(trabs ?? []) as TrabDueRow[]}
        year={year}
        month={month}
        arrearsFrom={params.arrearsFrom ?? ""}
        orgName={settings?.org_name ?? "مؤسستي"}
        currencySymbol={settings?.currency_symbol ?? "ر.س"}
      />

      <ReviewedByFooter name={settings?.reviewed_by} />
    </div>
  );
}
