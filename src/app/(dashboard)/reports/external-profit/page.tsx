import { createClient } from "@/lib/supabase/server";
import {
  ExternalProfitTable,
  type ExternalProfitRow,
} from "@/components/reports/ExternalProfitTable";
import { ErrorBanner } from "@/components/ui/ErrorBanner";
import { ReviewedByFooter } from "@/components/ui/ReviewedByFooter";

// ربح الرحلات الخارجية (0070) — سعر العميل وما للمورّد والفرق.
// ⚠️ داخليّ بحت: لا يُسلَّم لمورّد ولا لسائق. وكشف المورّد له صفحته
//    ومصدره دالة لا تُرجع سعر العميل أصلاً.

function firstDayOfMonth() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
}
function today() {
  return new Date().toISOString().slice(0, 10);
}

export default async function ExternalProfitPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; vendor?: string }>;
}) {
  const params = await searchParams;
  const from = params.from || firstDayOfMonth();
  const to = params.to || today();
  const vendorId = params.vendor ?? "";

  const supabase = await createClient();

  const [{ data: rows, error }, { data: vendors }, { data: settings }] = await Promise.all([
    supabase.rpc("fn_external_trip_profit_lines", {
      p_from: from,
      p_to: to,
      p_vendor_id: vendorId || null,
    }),
    supabase.from("vendors").select("id, name").order("name"),
    supabase.from("settings").select("org_name, currency_symbol, reviewed_by").single(),
  ]);

  return (
    <div className="flex flex-col gap-6">
      <div className="print:hidden">
        <h1 className="text-xl font-bold text-zinc-900">ربح الرحلات الخارجية</h1>
        <p className="text-sm text-zinc-500">
          سعر الرحلة للعميل، ومبلغها للمورّد، والربح بينهما — تقرير داخلي
        </p>
      </div>

      <ErrorBanner
        error={error}
        hint="تأكد من تشغيل ملف SQL رقم 0070 (تقريرا التربات والربح بالسطر)."
      />

      <ExternalProfitTable
        rows={(rows ?? []) as ExternalProfitRow[]}
        vendors={(vendors ?? []) as { id: string; name: string }[]}
        from={from}
        to={to}
        vendorId={vendorId}
        orgName={settings?.org_name ?? "مؤسستي"}
        currencySymbol={settings?.currency_symbol ?? "ر.س"}
      />

      <ReviewedByFooter name={settings?.reviewed_by} />
    </div>
  );
}
