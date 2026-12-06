import { createClient } from "@/lib/supabase/server";
import { TrabLinesTable, type TrabLineRow } from "@/components/reports/TrabLinesTable";
import { ErrorBanner } from "@/components/ui/ErrorBanner";
import { ReviewedByFooter } from "@/components/ui/ReviewedByFooter";

// تربات السائقين بالسطر (0070) — رحلةً رحلةً، بتفصيل الترب الأساسي وترب
// المواقع. وتقرير الترب القديم (/reports/driver-payments) ملخّصٌ لكل سائق،
// فالاثنان يكمّلان ولا يتكرّران.

function firstDayOfMonth() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
}
function today() {
  return new Date().toISOString().slice(0, 10);
}

export default async function TrabLinesPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; driver?: string; company?: string }>;
}) {
  const params = await searchParams;
  const from = params.from || firstDayOfMonth();
  const to = params.to || today();
  const driverId = params.driver ?? "";
  const companyId = params.company ?? "";

  const supabase = await createClient();

  const [{ data: rows, error }, { data: drivers }, { data: companies }, { data: settings }] =
    await Promise.all([
      supabase.rpc("fn_driver_trab_lines", {
        p_from: from,
        p_to: to,
        p_driver_id: driverId || null,
        p_company_id: companyId || null,
      }),
      supabase
        .from("drivers")
        .select("id, name")
        .eq("employment_type", "internal")
        .order("name"),
      supabase.from("companies").select("id, name").order("name"),
      supabase.from("settings").select("org_name, currency_symbol, reviewed_by").single(),
    ]);

  return (
    <div className="flex flex-col gap-6">
      <div className="print:hidden">
        <h1 className="text-xl font-bold text-zinc-900">تربات السائقين (بالسطر)</h1>
        <p className="text-sm text-zinc-500">
          كل رحلة بخط سيرها وتفصيل تربها — للتصدير إلى Excel ومراجعتها بنداً بنداً
        </p>
      </div>

      <ErrorBanner
        error={error}
        hint="تأكد من تشغيل ملف SQL رقم 0070 (تقريرا التربات والربح بالسطر)."
      />

      <TrabLinesTable
        rows={(rows ?? []) as TrabLineRow[]}
        drivers={(drivers ?? []) as { id: string; name: string }[]}
        companies={(companies ?? []) as { id: string; name: string }[]}
        from={from}
        to={to}
        driverId={driverId}
        companyId={companyId}
        orgName={settings?.org_name ?? "مؤسستي"}
        currencySymbol={settings?.currency_symbol ?? "ر.س"}
      />

      <ReviewedByFooter name={settings?.reviewed_by} />
    </div>
  );
}
