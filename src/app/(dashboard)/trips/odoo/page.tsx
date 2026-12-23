import { createClient } from "@/lib/supabase/server";
import { ImportWorkflow } from "@/components/trips/import/ImportWorkflow";
import { ErrorBanner } from "@/components/ui/ErrorBanner";
import { getOdooStatus } from "../odoo/actions";

export default async function TripsOdooSyncPage() {
  const supabase = await createClient();
  const odoo = await getOdooStatus();

  // نجلب معدَّلات السائقين وخطوط سيرهم حتى تعرض المعاينة الترب الحقيقي قبل
  // التأكيد، بدل أن يُملأ على الخادم وقت الحفظ فلا يراه المستخدم.
  const [
    { data: drivers },
    { data: companies },
    { data: vendors, error: vendorsError },
    { data: routeRates },
    { data: globalRouteRates },
    { data: aliasRows },
    { data: companyAliasRows },
  ] =
    await Promise.all([
      supabase
        .from("drivers")
        .select("id, name, default_trip_payment, extra_stop_rate, employment_type, vendor_id, odoo_partner_id")
        .order("name"),
      supabase.from("companies").select("id, name, odoo_partner_id").order("name"),
      supabase.from("vendors").select("id, name").eq("status", "active").order("name"),
      supabase.from("v_driver_effective_rates").select("driver_id, from_city, to_city, trab_amount"),
      // خطوط السير العامة (0035) — لسائقي الشركة فقط
      supabase.from("route_rates").select("from_city, to_city, trab_amount"),
      // أسماء السائقين البديلة (0071) — استعلام مستقل كي لا يُسقط غيابُ
      // الجدول قبل تشغيل الملف بقيةَ الصفحة
      supabase.from("driver_name_aliases").select("normalized, driver_id"),
      // وأسماء العملاء البديلة (0075) — بالمنطق نفسه
      supabase.from("company_name_aliases").select("normalized, company_id"),
    ]);

  const ratesByDriver = new Map<string, { from_city: string; to_city: string; trab_amount: number }[]>();
  for (const r of routeRates ?? []) {
    const list = ratesByDriver.get(r.driver_id as string) ?? [];
    list.push({
      from_city: r.from_city as string,
      to_city: r.to_city as string,
      trab_amount: Number(r.trab_amount) || 0,
    });
    ratesByDriver.set(r.driver_id as string, list);
  }

  // اسم المورّد بجانب السائق في القائمة — الأسماء الخارجية تتشابه
  const vendorNameById = new Map(
    (vendors ?? []).map((v) => [v.id as string, v.name as string])
  );

  const driverOptions = (drivers ?? []).map((d) => ({
    id: d.id as string,
    name: d.name as string,
    default_trip_payment: Number(d.default_trip_payment) || 0,
    extra_stop_rate: Number(d.extra_stop_rate) || 0,
    employment_type: d.employment_type as "internal" | "external",
    vendor_name: d.vendor_id ? (vendorNameById.get(d.vendor_id as string) ?? null) : null,
    route_rates: ratesByDriver.get(d.id as string) ?? [],
    odoo_partner_id: (d.odoo_partner_id as number | null) ?? null,
  }));

  const driverAliases = Object.fromEntries(
    (aliasRows ?? []).map((a) => [a.normalized as string, a.driver_id as string])
  );

  const companyAliases = Object.fromEntries(
    (companyAliasRows ?? []).map((a) => [a.normalized as string, a.company_id as string])
  );

  const globalRates = (globalRouteRates ?? []).map((r) => ({
    from_city: r.from_city as string,
    to_city: r.to_city as string,
    trab_amount: Number(r.trab_amount) || 0,
  }));

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-bold text-zinc-900">مزامنة الرحلات من أودو</h1>
        <p className="text-sm text-zinc-500">
          حدّد فترة ويجلبها النظام من أودو قراءةً فقط — ثم تراجعها قبل الحفظ، والمستورد سابقاً يُستبعَد وحده
        </p>
      </div>

      <ErrorBanner
        error={vendorsError}
        hint="تأكد من تشغيل ملف SQL رقم 0043 (الموردون)."
      />

      <ImportWorkflow
        drivers={driverOptions}
        companies={companies ?? []}
        vendors={vendors ?? []}
        globalRouteRates={globalRates}
        driverAliases={driverAliases}
        companyAliases={companyAliases}
        source="odoo"
        odooReady={odoo.ready}
        odooMissing={odoo.missing}
        odooDeployEnv={odoo.deployEnv}
      />
    </div>
  );
}
