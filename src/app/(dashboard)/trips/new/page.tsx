import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { TripForm } from "@/components/trips/TripForm";

export default async function NewTripPage({
  searchParams,
}: {
  searchParams: Promise<{ copy?: string }>;
}) {
  const { copy } = await searchParams;
  const supabase = await createClient();

  // تكرار رحلة: تُقرأ الأصلية ويُملأ بها النموذج، ويبقى **تاريخ اليوم**
  // هو المقترح — فالتكرار سببه اختلاف التاريخ، وترك تاريخ الأصل كان
  // يُغري بحفظ نسخةٍ في اليوم نفسه سهواً.
  const { data: source } = copy
    ? await supabase.from("trips").select("*").eq("id", copy).maybeSingle()
    : { data: null };

  const [{ data: driversRaw }, { data: companies }, { data: vehicleTypes }, { data: settings }, { data: globalRouteRates }, { data: effectiveRates }] =
    await Promise.all([
      supabase
        .from("drivers")
        .select(
          "id, name, default_trip_payment, extra_stop_rate, employment_type"
        )
        .eq("status", "active")
        .order("name"),
      supabase
        .from("companies")
        .select("id, name, extra_location_rate")
        .eq("status", "active")
        .order("name"),
      supabase
        .from("vehicle_types")
        .select("slug, name_ar")
        .eq("is_active", true)
        .order("sort_order"),
      supabase.from("settings").select("currency_symbol").single(),
      supabase.from("route_rates").select("from_city, to_city, trab_amount"),
      // خطوط السير الفعّالة: خاصة بالسائق ثم خطوط مورّده (0047)
      supabase.from("v_driver_effective_rates").select("driver_id, from_city, to_city, trab_amount"),
    ]);

  // خطوط السير الفعّالة لكل سائق: خاصة به ثم خطوط مورّده (0047)
  const effectiveByDriver = new Map<string, { from_city: string; to_city: string; trab_amount: number }[]>();
  for (const r of effectiveRates ?? []) {
    const list = effectiveByDriver.get(r.driver_id as string) ?? [];
    list.push({
      from_city: r.from_city as string,
      to_city: r.to_city as string,
      trab_amount: Number(r.trab_amount) || 0,
    });
    effectiveByDriver.set(r.driver_id as string, list);
  }

  const drivers = (driversRaw ?? []).map((d) => ({
    id: d.id,
    name: d.name,
    default_trip_payment: d.default_trip_payment,
    extra_stop_rate: d.extra_stop_rate,
    employment_type: d.employment_type,
    route_rates: effectiveByDriver.get(d.id as string) ?? [],
  }));

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link
          href="/trips"
          className="mb-2 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-900"
        >
          <ArrowRight size={15} />
          العودة للرحلات
        </Link>
        <h1 className="text-xl font-bold text-zinc-900">
          {source ? "تكرار رحلة" : "إضافة رحلة جديدة"}
        </h1>
        {source && (
          <p className="text-sm text-zinc-500">
            نسخةٌ من رحلةٍ سابقة بنفس السائق وخط السير والأسعار — غيّر التاريخ واحفظ.
            الرحلة الأصلية لا تتأثّر.
          </p>
        )}
      </div>

      <TripForm
        drivers={drivers}
        companies={companies ?? []}
        vehicleTypes={vehicleTypes ?? []}
        globalRouteRates={globalRouteRates ?? []}
        currencySymbol={settings?.currency_symbol ?? "ر.س"}
        duplicate={!!source}
        initialData={
          source
            ? {
                id: source.id as string,
                // رقم الرحلة لا يُنسخ: هو معرّفها عند العميل، ونسخه يصنع رقمين متطابقين
                trip_number: "",
                driver_id: (source.driver_id as string) ?? "",
                company_id: (source.company_id as string) ?? "",
                trip_date: new Date().toISOString().slice(0, 10),
                from_location: (source.from_location as string) ?? "",
                to_location: (source.to_location as string) ?? "",
                branches_count: Number(source.branches_count) || 0,
                vehicle_type_slug: (source.vehicle_type_slug as string | null) ?? null,
                base_fare: Number(source.base_fare) || 0,
                labor_fare: Number(source.labor_fare) || 0,
                extra_location_fare: Number(source.extra_location_fare) || 0,
                extra_loading_fare: Number(source.extra_loading_fare) || 0,
                overnight_fare: Number(source.overnight_fare) || 0,
                driver_base_payment: Number(source.driver_base_payment) || 0,
                driver_overnight_payment: Number(source.driver_overnight_payment) || 0,
                // الديزل لا يُنسخ: مصروفُ يومٍ بعينه لا وصفٌ للرحلة
                diesel_amount: 0,
                requester: (source.requester as string | null) ?? null,
                status: "new",
                notes: (source.notes as string | null) ?? null,
              }
            : undefined
        }
      />
    </div>
  );
}
