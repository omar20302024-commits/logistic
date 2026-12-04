import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, Truck, Banknote, Fuel, TrendingUp, Wallet } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { formatCurrency, formatNumber } from "@/lib/format";
import { StatCard } from "@/components/dashboard/StatCard";
import { LedgerSection } from "@/components/drivers/LedgerSection";
import { CustodySection } from "@/components/drivers/CustodySection";
import { DieselSection } from "@/components/drivers/DieselSection";
import { OilChangeSection } from "@/components/drivers/OilChangeSection";
import { OIL_CATEGORY } from "@/lib/validation/expense";
import type { DieselOverlap } from "@/app/(dashboard)/drivers/diesel-actions";
import { RouteRatesSection } from "@/components/drivers/RouteRatesSection";
import { SalaryAdditionsSection } from "@/components/drivers/SalaryAdditionsSection";
import type { SalaryAddition } from "@/app/(dashboard)/drivers/salary-addition-actions";
import { TripPaymentsEditor } from "@/components/trips/TripPaymentsEditor";
import type { TripPaymentRow } from "@/app/(dashboard)/drivers/pricing-actions";
import { SettlementsSection } from "@/components/drivers/SettlementsSection";
import { LeavesSection } from "@/components/drivers/LeavesSection";
import { PublicLinkSection } from "@/components/drivers/PublicLinkSection";
import { ErrorBanner } from "@/components/ui/ErrorBanner";

export default async function DriverDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();

  const { data: driver, error: driverError } = await supabase
    .from("drivers")
    .select("*")
    .eq("id", id)
    .single();

  if (driverError || !driver) notFound();

  const { data: settings } = await supabase
    .from("settings")
    .select("currency_symbol")
    .single();
  const currencySymbol = settings?.currency_symbol ?? "ر.س";

  const { data: summary, error: summaryError } = await supabase
    .rpc("fn_driver_period_summary", {
      p_driver_id: id,
      p_from: "2000-01-01",
      p_to: new Date().toISOString().slice(0, 10),
    })
    .single();

  const s = (summary as {
    trips_count: number;
    total_trip_amount: number;
    total_driver_payment: number;
    total_diesel: number;
    operating_profit: number;
    net_salary: number;
    custody_balance: number;
    total_due_to_driver: number;
  } | null) ?? {
    trips_count: 0,
    total_trip_amount: 0,
    total_driver_payment: 0,
    total_diesel: 0,
    operating_profit: 0,
    net_salary: 0,
    custody_balance: 0,
    total_due_to_driver: 0,
  };

  const [
    { data: advances },
    { data: deductions },
    { data: custodyEntries },
    { data: routeRates },
    { data: dieselEntries },
    { data: oilChanges },
    { data: monthlyDiesel },
    { data: dieselOverlapsRaw },
    { data: carriedRaw },
    { data: salaryAdditions },
  ] = await Promise.all([
      supabase
        .from("driver_advances")
        .select("*")
        .eq("driver_id", id)
        .order("date", { ascending: false }),
      supabase
        .from("driver_deductions")
        .select("*")
        .eq("driver_id", id)
        .order("date", { ascending: false }),
      supabase
        .from("driver_custody_entries")
        .select("*")
        .eq("driver_id", id)
        .order("date", { ascending: false }),
      supabase
        .from("driver_route_rates")
        .select("*")
        .eq("driver_id", id)
        .order("from_city"),
      // تفويلات الديزل (0039) — آخر 100 تكفي للمراجعة بلا إثقال الصفحة
      supabase
        .from("driver_diesel_entries")
        .select("id, date, to_date, amount, reference, notes")
        .eq("driver_id", id)
        .order("date", { ascending: false })
        .limit(100),
      // تغيير الزيت (0040) — مصروفات الشركة المربوطة بهذا السائق
      supabase
        .from("expenses")
        .select("id, date, amount, notes")
        .eq("driver_id", id)
        .eq("category", OIL_CATEGORY)
        .order("date", { ascending: false })
        .limit(100),
      // الديزل الشهري: المصدر الذي يُخصم من الربح، وتغذّيه تفويلات 0039
      supabase.from("driver_monthly_diesel").select("amount").eq("driver_id", id),
      // ازدواج الديزل: شهور فيها ديزل رحلات وديزل شهري معاً (0041)
      supabase.rpc("fn_driver_diesel_overlap", { p_driver_id: id }),
      // متبقٍّ من تصفية سابقة دُفعت ناقصةً (0048)
      supabase.rpc("fn_driver_carried_balance", { p_driver_id: id }),
      // إضافات على الراتب (0053) — أيام شهر سابق تُصرف مع الحالي
      supabase
        .from("driver_salary_additions")
        .select("id, date, amount, reason, for_year, for_month, days")
        .eq("driver_id", id)
        .order("date", { ascending: false })
        .limit(100),
    ]);

  const carriedBalance = Number(carriedRaw ?? 0) || 0;

  // كرت «إجمالي الديزل» كان يقرأ trips.diesel_amount وحده — أي الديزل القديم
  // المسجَّل على الرحلة — فلا يرى قسم الديزل إطلاقاً. والربح يخصم الاثنين معاً
  // (ديزل الرحلة داخل trip_profit، والشهري عبر fn_monthly_diesel_total)،
  // فالكرت يجمعهما ليطابق ما يُخصم فعلاً.
  const monthlyDieselTotal = (monthlyDiesel ?? []).reduce(
    (sum, r) => sum + (Number(r.amount) || 0),
    0
  );
  const companyDieselTotal = Number(s.total_diesel || 0) + monthlyDieselTotal;

  // تسعير رحلاته: المصفّاة تُعرض مقفلة لا مخفيّة، ليُفهم لماذا لا تُعدَّل.
  const { data: pricingRaw, error: pricingError } = await supabase
    .from("trips")
    .select(
      "id, trip_number, trip_date, from_location, to_location, trip_amount, driver_base_payment, driver_trip_payment, settlement_id, vendor_settlement_id, companies(name)"
    )
    .eq("driver_id", id)
    .neq("status", "cancelled")
    .order("trip_date", { ascending: false })
    .limit(200);

  const pricingTrips: TripPaymentRow[] = (pricingRaw ?? []).map((t) => ({
    id: t.id as string,
    trip_number: (t.trip_number as string) ?? "",
    trip_date: t.trip_date as string,
    company_name: (t.companies as { name?: string } | null)?.name ?? "—",
    from_location: (t.from_location as string) ?? "",
    to_location: (t.to_location as string) ?? "",
    trip_amount: Number(t.trip_amount) || 0,
    driver_base_payment: Number(t.driver_base_payment) || 0,
    driver_trip_payment: Number(t.driver_trip_payment) || 0,
    settled: t.settlement_id !== null || t.vendor_settlement_id !== null,
  }));

  // رحلات السائق: لربط مصروفاته برحلة، ولاختيار ما يُصفّى
  const { data: driverTrips } = await supabase
    .from("trips")
    .select("id, trip_number, trip_date, diesel_amount, driver_trip_payment, settlement_id, status")
    .eq("driver_id", id)
    .order("trip_date", { ascending: false })
    .limit(200);

  const { data: settlements } = await supabase
    .from("driver_settlements")
    .select("*")
    .eq("driver_id", id)
    .order("to_date", { ascending: false });

  const { data: leaves } = await supabase
    .from("driver_leaves")
    .select("*")
    .eq("driver_id", id)
    .order("from_date", { ascending: false });

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link
          href="/drivers"
          className="mb-2 inline-flex items-center gap-1 text-sm text-zinc-500 hover:text-zinc-900"
        >
          <ArrowRight size={15} />
          العودة للسائقين
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-zinc-900">{driver.name}</h1>
            <p className="text-sm text-zinc-500" dir="ltr">
              {driver.phone || "—"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`rounded-full px-3 py-1 text-xs font-medium ${
                driver.employment_type === "external"
                  ? "bg-purple-100 text-purple-700"
                  : "bg-blue-100 text-blue-700"
              }`}
            >
              {driver.employment_type === "external" ? "مورد خارجي" : "موظف داخلي"}
            </span>
            <span
              className={`rounded-full px-3 py-1 text-xs font-medium ${
                driver.status === "active"
                  ? "bg-emerald-100 text-emerald-700"
                  : "bg-zinc-100 text-zinc-500"
              }`}
            >
              {driver.status === "active" ? "نشط" : "غير نشط"}
            </span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Link
          href={`/statement?driver=${id}`}
          className="rounded-lg border border-zinc-300 px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50"
        >
          كشف حساب السائق
        </Link>
        <button
          disabled
          title="سيُفعَّل في مرحلة لاحقة"
          className="cursor-not-allowed rounded-lg border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-400"
        >
          تقرير الربحية (قريباً)
        </button>
      </div>

      <ErrorBanner error={summaryError} hint="تأكد من تشغيل ملف SQL رقم 0003 (دالة fn_driver_period_summary)." />

      <div>
        <h2 className="mb-3 text-sm font-bold text-zinc-900">ملخص كل الأوقات</h2>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          <StatCard label="عدد الرحلات" value={formatNumber(s.trips_count)} icon={Truck} />
          <StatCard
            label="إجمالي قيمة الرحلات"
            value={formatCurrency(s.total_trip_amount, currencySymbol)}
            icon={Banknote}
          />
          <StatCard
            label="إجمالي الترب"
            value={formatCurrency(s.total_driver_payment, currencySymbol)}
            icon={Wallet}
          />
          <StatCard
            label="إجمالي الديزل"
            value={formatCurrency(companyDieselTotal, currencySymbol)}
            icon={Fuel}
            tone="warning"
          />
          <StatCard
            label="الربح التشغيلي"
            value={formatCurrency(s.operating_profit, currencySymbol)}
            icon={TrendingUp}
            tone="positive"
          />
          <StatCard
            label="صافي الراتب (كل الفترات)"
            value={formatCurrency(s.net_salary, currencySymbol)}
            icon={Wallet}
          />
          <StatCard
            label="رصيد العهدة"
            value={formatCurrency(Math.abs(s.custody_balance), currencySymbol)}
            icon={Wallet}
            tone={s.custody_balance > 0 ? "warning" : s.custody_balance < 0 ? "negative" : "default"}
          />
          <StatCard
            label="إجمالي المستحق للسائق"
            value={formatCurrency(
              Number(s.total_due_to_driver || 0) + carriedBalance,
              currencySymbol
            )}
            icon={Banknote}
            tone="positive"
          />
        </div>
      </div>

      {carriedBalance > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span className="font-medium">
            متبقٍّ من تصفية سابقة:{" "}
            <span dir="ltr">{formatCurrency(carriedBalance, currencySymbol)}</span>
          </span>{" "}
          — دُفع أقل من المستحق وقتها، فالفرق محسوب ضمن «إجمالي المستحق» أعلاه.
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <LedgerSection
          type="advance"
          driverId={id}
          entries={advances ?? []}
          currencySymbol={currencySymbol}
        />
        <LedgerSection
          type="deduction"
          driverId={id}
          entries={deductions ?? []}
          currencySymbol={currencySymbol}
        />
      </div>

      <CustodySection
        driverId={id}
        entries={custodyEntries ?? []}
        balance={s.custody_balance}
        trips={driverTrips ?? []}
        currencySymbol={currencySymbol}
      />

      <SalaryAdditionsSection
        driverId={id}
        basicSalary={Number(driver.salary) || 0}
        entries={(salaryAdditions ?? []) as SalaryAddition[]}
        currencySymbol={currencySymbol}
      />

      <LeavesSection driverId={id} leaves={leaves ?? []} />

      <SettlementsSection
        driverId={id}
        driverName={driver.name}
        settlements={settlements ?? []}
        currencySymbol={currencySymbol}
        carriedBalance={carriedBalance}
      />

      <DieselSection
        driverId={id}
        entries={dieselEntries ?? []}
        overlaps={(dieselOverlapsRaw ?? []) as DieselOverlap[]}
        currencySymbol={currencySymbol}
      />

      <OilChangeSection
        driverId={id}
        entries={oilChanges ?? []}
        currencySymbol={currencySymbol}
      />

      <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm">
        <div className="mb-3">
          <h3 className="text-sm font-bold text-zinc-900">
            {driver.employment_type === "external"
              ? "سعر السائق/المورّد لكل رحلة"
              : "ترب الرحلات"}
          </h3>
          <p className="text-xs text-zinc-500">
            يُكتب وقت تسجيل الرحلة، ويُعدَّل من هنا بعدها. سعر الحملة على العميل لا يتغيّر.
          </p>
        </div>
        <ErrorBanner error={pricingError} />
        <TripPaymentsEditor
          scope={{ kind: "driver", id }}
          rows={pricingTrips}
          currencySymbol={currencySymbol}
        />
      </div>

      <RouteRatesSection driverId={id} rates={routeRates ?? []} currencySymbol={currencySymbol} />

      <PublicLinkSection
        driverId={id}
        token={driver.public_token}
        enabled={driver.public_link_enabled}
        statementYear={driver.statement_year}
        statementMonth={driver.statement_month}
        // العمود غائب قبل 0067 — والغياب يعني الإظهار كما كان
        showTrabs={driver.public_show_trabs !== false}
      />

      {driver.notes && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-4 text-sm text-zinc-600">
          <span className="font-medium text-zinc-900">ملاحظات: </span>
          {driver.notes}
        </div>
      )}
    </div>
  );
}
