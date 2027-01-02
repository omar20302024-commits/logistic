"use client";

import { Fragment, useState } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { FileSpreadsheet, Printer, Wallet, Banknote, AlertTriangle, Users } from "lucide-react";
import { formatCurrency, formatNumber } from "@/lib/format";
import { EmptyState } from "@/components/ui/EmptyState";

const MONTHS = [
  "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
  "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر",
];

export type SalaryDueRow = {
  driver_id: string;
  driver_name: string;
  basic_salary: number;
  worked_days: number;
  leave_days: number;
  earned_salary: number;
  additions: number;
  deductions: number;
  advances: number;
  net_salary: number;
  paid_amount: number;
  remaining_amount: number;
  arrears: number;
  arrears_months: number;
  /** بيان المتأخرات بالشهور: «2026-11: 800 · 2026-10: 500» */
  arrears_note: string | null;
  other_dues: number;
  work_expenses: number;
  work_expenses_note: string | null;
  total_due: number;
  has_salary_row: boolean;
};

export type TrabDueRow = {
  driver_id: string;
  driver_name: string;
  employment_type: "internal" | "external";
  vendor_name: string | null;
  trips_count: number;
  total_trabs: number;
  trab_advances: number;
  trab_deductions: number;
  carried_balance: number;
};

/**
 * كشف المستحقات الشهري — بابان منفصلان، وإجمالٌ جامع.
 *
 * 📌 الراتب يُصرف في موعده والتربات عند التصفية، فالبابان يبقيان
 *    جدولين لا جدولاً واحداً: لكلٍّ مجاميعه وتفصيله واستبعاده.
 *
 * 🧮 لكنّ السؤال «كم لهذا السائق عندي؟» سؤالٌ مشروع لا يجيبه جدولان
 *    يُقرآن بالتنقّل بينهما. فأُضيف في صفّ الراتب عمودا «الترب»
 *    و«الإجمالي الكلي» = الراتب + ترب الشهر، من البيانات نفسها بلا
 *    استعلامٍ جديد. وهو **رقم معرفة لا رقم صرف**، ومكتوبٌ تحت الجدول
 *    أنه كذلك — فالجمع الحسابيّ صحيح والصرفُ في يومين لا يوم.
 *
 * 🔑 والسلف والخصومات في قسم الرواتب وحده بقرار المستخدم — هي تُحمَّل
 *    على الراتب عملياً. وما وُجد منها محمَّلاً على التربات يُنبَّه إليه
 *    ولا يُحسب، فلا يختفي مالٌ لأن عموداً حُذف.
 */
export function MonthlyDuesView({
  salaries,
  trabs,
  year,
  month,
  arrearsFrom,
  orgName,
  currencySymbol,
}: {
  salaries: SalaryDueRow[];
  trabs: TrabDueRow[];
  year: number;
  month: number;
  /** بداية احتساب المتأخرات YYYY-MM — الفارغ: كل الشهور */
  arrearsFrom: string;
  orgName: string;
  currencySymbol: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [exporting, setExporting] = useState(false);

  /**
   * الفئة: الرواتب لسائقي الشركة وحدهم بطبيعتها — الخارجيّ لا راتب له
   * بل ترب. فاختيار «الخارجيون» يُخفي قسم الرواتب ويقول السبب، ولا
   * يعرضه فارغاً فيُظنّ أن الرواتب ضاعت.
   */
  const [kind, setKind] = useState<"all" | "internal" | "external">("all");

  /**
   * التحديد بالاستثناء: الفارغ يعني «الكل»، فالتقرير يعمل بلا إعداد.
   * ومفتاحان منفصلان — القسمان مستقلّان، واستبعاد سائق من الرواتب لا
   * يعني استبعاده من التربات.
   */
  const [salaryOff, setSalaryOff] = useState<Record<string, boolean>>({});
  const [trabOff, setTrabOff] = useState<Record<string, boolean>>({});

  const monthLabel = `${MONTHS[month - 1]} ${year}`;

  const setParam = (key: string, value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set(key, value);
    else params.delete(key);
    router.push(`${pathname}?${params.toString()}`);
  };

  const setMonth = (value: string) => {
    const [y, m] = value.split("-").map(Number);
    const params = new URLSearchParams(searchParams.toString());
    params.set("year", String(y));
    params.set("month", String(m));
    router.push(`${pathname}?${params.toString()}`);
  };

  const showSalaries = kind !== "external";
  const visibleSalaries = showSalaries
    ? salaries.filter((r) => !salaryOff[r.driver_id])
    : [];

  const kindTrabs = trabs.filter((r) =>
    kind === "all" ? true : r.employment_type === kind
  );
  const visibleTrabs = kindTrabs.filter((r) => !trabOff[r.driver_id]);

  const internalTrabs = visibleTrabs.filter((r) => r.employment_type === "internal");
  const externalTrabs = visibleTrabs.filter((r) => r.employment_type === "external");

  const sumTrabs = (rows: TrabDueRow[]) =>
    rows.reduce(
      (a, r) => ({
        trips: a.trips + Number(r.trips_count || 0),
        trabs: a.trabs + Number(r.total_trabs || 0),
      }),
      { trips: 0, trabs: 0 }
    );

  /**
   * جسرٌ بين البابين: ترب السائق مفهرساً بمعرّفه.
   *
   * لا استعلام جديد — الكشفان ينزلان معاً من الصفحة أصلاً، وكلاهما
   * مفتاحه driver_id. ودالة الرواتب تُرجع كل سائق داخليٍّ نشط، ودالة
   * التربات كل من له رحلة، فلا يقع داخليٌّ له ترب خارج جدول الرواتب.
   * والخارجيّ لا راتب له فلا صفَّ له هنا أصلاً — تربه في بابه وحده.
   */
  const trabByDriver = new Map(trabs.map((r) => [r.driver_id, r]));

  /**
   * المستبعَد من باب التربات مستبعَدٌ من إجماليه الكلّي أيضاً: استثناءٌ
   * واحد بأثرٍ واحد. ولولا ذلك لظهر مالٌ في «الإجمالي الكلي» نُزع من
   * الجدول الذي تحته.
   */
  const trabOf = (driverId: string) =>
    trabOff[driverId] ? 0 : Number(trabByDriver.get(driverId)?.total_trabs ?? 0);
  const tripsOf = (driverId: string) =>
    trabOff[driverId] ? 0 : Number(trabByDriver.get(driverId)?.trips_count ?? 0);

  const sTotals = visibleSalaries.reduce(
    (a, r) => ({
      earned: a.earned + Number(r.earned_salary || 0),
      additions: a.additions + Number(r.additions || 0),
      deductions: a.deductions + Number(r.deductions || 0),
      advances: a.advances + Number(r.advances || 0),
      paid: a.paid + Number(r.paid_amount || 0),
      remaining: a.remaining + Number(r.remaining_amount || 0),
      arrears: a.arrears + Number(r.arrears || 0),
      other: a.other + Number(r.other_dues || 0),
      total: a.total + Number(r.total_due || 0),
      trabs: a.trabs + trabOf(r.driver_id),
      grand: a.grand + Number(r.total_due || 0) + trabOf(r.driver_id),
    }),
    { earned: 0, additions: 0, deductions: 0, advances: 0, paid: 0, remaining: 0, arrears: 0, other: 0, total: 0, trabs: 0, grand: 0 }
  );

  const tTotals = sumTrabs(visibleTrabs);
  const internalTotals = sumTrabs(internalTrabs);
  const externalTotals = sumTrabs(externalTrabs);
  // المجموعتان تظهران معاً فقط حين يُعرض الاثنان — وإلا فجدولٌ واحد
  const splitByKind = kind === "all" && internalTrabs.length > 0 && externalTrabs.length > 0;

  // ما حُذف من الأعمدة ولم يُحذف من الحساب — يُنبَّه إليه ولا يُحسب
  const flagged = visibleTrabs.filter(
    (r) =>
      Number(r.trab_advances || 0) > 0 ||
      Number(r.trab_deductions || 0) > 0 ||
      Number(r.carried_balance || 0) > 0
  );

  const withArrears = visibleSalaries.filter((r) => Number(r.arrears || 0) > 0).length;

  const handleExport = async () => {
    setExporting(true);
    try {
      const { exportSheetsToExcel } = await import("@/lib/excel");
      await exportSheetsToExcel({
        fileName: `مستحقات_${monthLabel.replace(" ", "_")}`,
        sheets: [
          {
            fileName: "",
            sheetName: "الرواتب",
            title: `${orgName} — مستحقات الرواتب`,
            subtitle: `${monthLabel} · ${formatNumber(visibleSalaries.length)} سائق`,
            columns: [
              { header: "السائق", key: "driver_name", width: 22 },
              { header: "الراتب", key: "basic_salary", width: 13, money: true },
              { header: "أيام العمل", key: "worked_days", width: 10, ltr: true },
              { header: "المستحق", key: "earned_salary", width: 13, money: true },
              { header: "إضافات", key: "additions", width: 12, money: true },
              { header: "خصومات", key: "deductions", width: 12, money: true },
              { header: "سلف", key: "advances", width: 12, money: true },
              { header: "المدفوع", key: "paid_amount", width: 13, money: true },
              { header: "متبقي الشهر", key: "remaining_amount", width: 14, money: true },
              { header: "متأخرات سابقة", key: "arrears", width: 14, money: true },
              { header: "بيان المتأخرات", key: "arrears_note", width: 34 },
              { header: "مبالغ أخرى", key: "other_dues", width: 13, money: true },
              { header: "بيان المبالغ الأخرى", key: "work_expenses_note", width: 40 },
              { header: "إجمالي الراتب", key: "total_due", width: 16, money: true },
              { header: "الترب", key: "trabs", width: 14, money: true },
              { header: "رحلات", key: "trips", width: 9, ltr: true },
              { header: "الإجمالي الكلي", key: "grand_total", width: 16, money: true },
            ],
            rows: visibleSalaries.map((r) => ({
              driver_name: r.driver_name,
              basic_salary: Number(r.basic_salary || 0),
              worked_days: Number(r.worked_days || 0),
              earned_salary: Number(r.earned_salary || 0),
              additions: Number(r.additions || 0),
              deductions: Number(r.deductions || 0),
              advances: Number(r.advances || 0),
              paid_amount: Number(r.paid_amount || 0),
              remaining_amount: Number(r.remaining_amount || 0),
              arrears: Number(r.arrears || 0),
              arrears_note: r.arrears_note ?? "",
              other_dues: Number(r.other_dues || 0),
              work_expenses_note: r.work_expenses_note ?? "",
              total_due: Number(r.total_due || 0),
              trabs: trabOf(r.driver_id),
              trips: tripsOf(r.driver_id),
              grand_total: Number(r.total_due || 0) + trabOf(r.driver_id),
            })),
            totals: {
              driver_name: "الإجمالي",
              earned_salary: sTotals.earned,
              additions: sTotals.additions,
              deductions: sTotals.deductions,
              advances: sTotals.advances,
              paid_amount: sTotals.paid,
              remaining_amount: sTotals.remaining,
              arrears: sTotals.arrears,
              other_dues: sTotals.other,
              total_due: sTotals.total,
              trabs: sTotals.trabs,
              grand_total: sTotals.grand,
            },
            footer:
              "«الإجمالي الكلي» = الراتب + ترب الشهر. مبلغُ ما له، لا مبلغُ دفعةٍ واحدة: الراتب في موعده والترب عند التصفية. وتفصيل التربات في الورقة التالية، وفيها الخارجيون.",
          },
          {
            fileName: "",
            sheetName: "التربات",
            title: `${orgName} — تربات ${monthLabel}`,
            subtitle: `رحلات ${monthLabel} · ${formatNumber(visibleTrabs.length)} سائق`,
            columns: [
              { header: "السائق", key: "driver_name", width: 22 },
              { header: "الفئة", key: "kind", width: 14 },
              { header: "المورّد", key: "vendor_name", width: 20 },
              { header: "الرحلات", key: "trips_count", width: 10, ltr: true },
              { header: "إجمالي التربات", key: "total_trabs", width: 16, money: true },
            ],
            rows: visibleTrabs.map((r) => ({
              driver_name: r.driver_name,
              kind: r.employment_type === "external" ? "خارجي" : "داخلي",
              vendor_name: r.vendor_name ?? "—",
              trips_count: Number(r.trips_count || 0),
              total_trabs: Number(r.total_trabs || 0),
            })),
            totals: {
              driver_name: "الإجمالي",
              trips_count: tTotals.trips,
              total_trabs: tTotals.trabs,
            },
            footer: "تربات رحلات هذا الشهر — منفصلة عن الرواتب",
          },
        ],
      });
    } finally {
      setExporting(false);
    }
  };

  const empty = salaries.length === 0 && trabs.length === 0;
  const offCount =
    salaries.filter((r) => salaryOff[r.driver_id]).length +
    kindTrabs.filter((r) => trabOff[r.driver_id]).length;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm print:hidden">
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-zinc-500">الشهر</label>
          <input
            type="month"
            dir="ltr"
            value={`${year}-${String(month).padStart(2, "0")}`}
            onChange={(e) => setMonth(e.target.value)}
            className="rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-900"
          />
        </div>

        {/* بداية احتساب المتأخرات: الشهور التي سبقت دخول النظام لم يُسجَّل
            دفعها فيه، فتظهر متأخرةً وهي مدفوعة. هنا تُستبعد بطلبك. */}
        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-zinc-500">المتأخرات من</label>
          <div className="flex items-center gap-1.5">
            <input
              type="month"
              dir="ltr"
              value={arrearsFrom}
              max={`${year}-${String(month).padStart(2, "0")}`}
              onChange={(e) => setParam("arrearsFrom", e.target.value)}
              className="rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-900"
            />
            {arrearsFrom && (
              <button
                type="button"
                onClick={() => setParam("arrearsFrom", "")}
                title="كل الشهور"
                className="rounded-lg border border-zinc-300 px-2 py-2 text-xs text-zinc-600 hover:bg-zinc-50"
              >
                الكل
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label className="text-xs font-medium text-zinc-500">الفئة</label>
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as typeof kind)}
            className="rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-900"
          >
            <option value="all">الكل (داخلي وخارجي)</option>
            <option value="internal">سائقو الشركة (داخلي)</option>
            <option value="external">الخارجيون والموردون</option>
          </select>
        </div>

        {offCount > 0 && (
          <button
            type="button"
            onClick={() => {
              setSalaryOff({});
              setTrabOff({});
            }}
            className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 hover:bg-amber-100"
          >
            إظهار الكل ({formatNumber(offCount)} مستبعَد)
          </button>
        )}

        <div className="mr-auto flex items-center gap-2">
          <button
            type="button"
            onClick={handleExport}
            disabled={exporting || empty}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-sm font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
          >
            <FileSpreadsheet size={15} />
            {exporting ? "جارٍ التصدير..." : "تصدير Excel (ورقتان)"}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={empty}
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2 text-sm font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
          >
            <Printer size={15} /> طباعة / PDF
          </button>
        </div>
      </div>

      {empty ? (
        <div className="rounded-2xl border border-zinc-200 bg-white shadow-sm">
          <EmptyState
            icon={Wallet}
            title={`لا مستحقات في ${monthLabel}`}
            description="اختر شهراً آخر، أو ولّد رواتب هذا الشهر أولاً"
          />
        </div>
      ) : (
        <>
          {/* ===== الرواتب ===== */}
          {!showSalaries && (
            <div className="rounded-2xl border border-zinc-200 bg-white px-5 py-4 text-sm text-zinc-600 shadow-sm">
              قسم الرواتب مخفيّ: السائق الخارجي لا راتب له بل ترب. اختر «الكل» أو
              «سائقو الشركة» لعرضه.
            </div>
          )}
          {showSalaries && (
          <section className="print-statement print-landscape overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm print:overflow-visible print:rounded-none print:border-0 print:shadow-none">
            <div className="bg-zinc-900 px-6 py-5 text-white">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h1 className="text-lg font-bold">{orgName}</h1>
                  <p className="text-sm text-zinc-300">مستحقات الرواتب — {monthLabel}</p>
                </div>
                <div className="flex items-start gap-6 text-left">
                  <div>
                    <div className="text-xs text-zinc-400">الرواتب</div>
                    <div className="text-base font-bold" dir="ltr">
                      {formatCurrency(sTotals.total, currencySymbol)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-zinc-400">الترب</div>
                    <div className="text-base font-bold text-sky-300" dir="ltr">
                      {formatCurrency(sTotals.trabs, currencySymbol)}
                    </div>
                  </div>
                  <div className="border-r border-zinc-700 pr-6">
                    <div className="text-xs text-zinc-400">الإجمالي الكلي</div>
                    <div className="text-lg font-bold text-emerald-300" dir="ltr">
                      {formatCurrency(sTotals.grand, currencySymbol)}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="print-keep grid grid-cols-2 gap-px border-b border-zinc-200 bg-zinc-200 sm:grid-cols-4 print:grid-cols-4">
              <Stat icon={Users} label="السائقون" value={formatNumber(visibleSalaries.length)} />
              <Stat
                icon={Wallet}
                label="متبقي هذا الشهر"
                value={formatCurrency(sTotals.remaining, currencySymbol)}
              />
              <Stat
                icon={AlertTriangle}
                label={`متأخرات (${formatNumber(withArrears)} سائق)`}
                value={formatCurrency(sTotals.arrears, currencySymbol)}
              />
              <Stat
                icon={Banknote}
                label="مبالغ أخرى"
                value={formatCurrency(sTotals.other, currencySymbol)}
              />
            </div>

            <div className="overflow-x-auto border-t border-zinc-200 print:overflow-visible">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-zinc-100 text-right text-xs text-zinc-500">
                    <th className="px-2 py-3 font-medium print:hidden">
                      <input
                        type="checkbox"
                        checked={visibleSalaries.length === salaries.length}
                        onChange={(e) =>
                          setSalaryOff(
                            e.target.checked
                              ? {}
                              : Object.fromEntries(salaries.map((d) => [d.driver_id, true]))
                          )
                        }
                        className="size-4 rounded border-zinc-300 align-middle accent-zinc-900"
                      />
                    </th>
                    <th className="px-3 py-3 font-medium">السائق</th>
                    <th className="px-3 py-3 font-medium">الراتب</th>
                    <th className="px-3 py-3 font-medium">أيام</th>
                    <th className="px-3 py-3 font-medium">المستحق</th>
                    <th className="px-3 py-3 font-medium">إضافات</th>
                    <th className="px-3 py-3 font-medium">خصومات</th>
                    <th className="px-3 py-3 font-medium">سلف</th>
                    <th className="px-3 py-3 font-medium">المدفوع</th>
                    <th className="px-3 py-3 font-medium">متبقي الشهر</th>
                    <th className="px-3 py-3 font-medium">متأخرات</th>
                    <th className="px-3 py-3 font-medium">مبالغ أخرى</th>
                    <th className="px-3 py-3 font-medium">إجمالي الراتب</th>
                    <th className="px-3 py-3 font-medium">الترب</th>
                    <th className="px-3 py-3 font-medium">الإجمالي الكلي</th>
                  </tr>
                </thead>
                <tbody>
                  {salaries.map((r) => {
                    const off = !!salaryOff[r.driver_id];
                    return (
                    <tr
                      key={r.driver_id}
                      className={`border-b border-zinc-50 align-top ${
                        off ? "opacity-40 print:hidden" : ""
                      }`}
                    >
                      <td className="px-2 py-2.5 print:hidden">
                        <input
                          type="checkbox"
                          checked={!off}
                          onChange={(e) =>
                            setSalaryOff((p) => ({ ...p, [r.driver_id]: !e.target.checked }))
                          }
                          className="size-4 rounded border-zinc-300 align-middle accent-zinc-900"
                        />
                      </td>
                      <td className="px-3 py-2.5 font-medium whitespace-nowrap text-zinc-900">
                        {r.driver_name}
                        {!r.has_salary_row && (
                          <span className="mr-1.5 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] text-amber-800">
                            لا مسير راتب
                          </span>
                        )}
                      </td>
                      <Money v={r.basic_salary} c={currencySymbol} />
                      <td className="px-3 py-2.5 text-zinc-600" dir="ltr">
                        {formatNumber(r.worked_days)}
                      </td>
                      <Money v={r.earned_salary} c={currencySymbol} />
                      <Money v={r.additions} c={currencySymbol} muted />
                      <Money v={r.deductions} c={currencySymbol} muted />
                      <Money v={r.advances} c={currencySymbol} muted />
                      <Money v={r.paid_amount} c={currencySymbol} muted />
                      <Money v={r.remaining_amount} c={currencySymbol} />
                      <td className="px-3 py-2.5 whitespace-nowrap" dir="ltr">
                        {Number(r.arrears) > 0 ? (
                          <div className="flex flex-col gap-0.5">
                            <span className="font-semibold text-red-600">
                              {formatCurrency(r.arrears, currencySymbol)}
                            </span>
                            {/* الشهور بأسمائها: رقمٌ بلا بيان لا يُراجَع */}
                            {r.arrears_note && (
                              <span className="text-[10px] text-zinc-500">
                                {r.arrears_note}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-zinc-300">—</span>
                        )}
                      </td>
                      {/* 💰 المبلغ وسببه في خليةٍ واحدة: رقمٌ بلا بيان يُسأل عنه */}
                      <td className="px-3 py-2.5">
                        {Number(r.other_dues) !== 0 ? (
                          <div className="flex flex-col gap-0.5">
                            <span
                              className={
                                Number(r.other_dues) > 0
                                  ? "font-semibold text-emerald-700"
                                  : "font-semibold text-red-600"
                              }
                              dir="ltr"
                            >
                              {formatCurrency(Math.abs(Number(r.other_dues)), currencySymbol)}
                            </span>
                            <span className="text-[10px] text-zinc-500">
                              {Number(r.other_dues) > 0 ? "له" : "عليه"}
                              {r.work_expenses_note ? ` — ${r.work_expenses_note}` : ""}
                            </span>
                          </div>
                        ) : (
                          <span className="text-zinc-300">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap font-medium text-zinc-700" dir="ltr">
                        {formatCurrency(r.total_due, currencySymbol)}
                      </td>
                      {/* ترب رحلات الشهر نفسه — وعدد الرحلات تحته، فالمبلغ
                          يُراجَع بما وراءه لا بذاته */}
                      <td className="px-3 py-2.5 whitespace-nowrap" dir="ltr">
                        {trabOf(r.driver_id) > 0 ? (
                          <div className="flex flex-col gap-0.5">
                            <span className="font-semibold text-sky-700">
                              {formatCurrency(trabOf(r.driver_id), currencySymbol)}
                            </span>
                            <span className="text-[10px] text-zinc-500">
                              {formatNumber(tripsOf(r.driver_id))} رحلة
                            </span>
                          </div>
                        ) : (
                          <span className="text-zinc-300">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap font-bold text-zinc-900" dir="ltr">
                        {formatCurrency(
                          Number(r.total_due || 0) + trabOf(r.driver_id),
                          currencySymbol
                        )}
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-zinc-50 font-bold text-zinc-900">
                    <td className="px-2 py-3 print:hidden" />
                    <td className="px-3 py-3" colSpan={3}>
                      الإجمالي ({formatNumber(visibleSalaries.length)} سائق)
                    </td>
                    <Money v={sTotals.earned} c={currencySymbol} />
                    <Money v={sTotals.additions} c={currencySymbol} />
                    <Money v={sTotals.deductions} c={currencySymbol} />
                    <Money v={sTotals.advances} c={currencySymbol} />
                    <Money v={sTotals.paid} c={currencySymbol} />
                    <Money v={sTotals.remaining} c={currencySymbol} />
                    <Money v={sTotals.arrears} c={currencySymbol} />
                    <Money v={sTotals.other} c={currencySymbol} />
                    <Money v={sTotals.total} c={currencySymbol} />
                    <Money v={sTotals.trabs} c={currencySymbol} />
                    <Money v={sTotals.grand} c={currencySymbol} />
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* الرقم الجامع موجودٌ لأنه مطلوب، والتحذير معه لأنه صحيح:
                أن تعرف ما لهذا السائق عليك شيء، وأن تصرفه دفعةً واحدة
                شيءٌ آخر. */}
            <p className="px-6 pt-4 text-[11px] text-zinc-600">
              <strong className="text-zinc-800">«الإجمالي الكلي»</strong> = إجمالي
              الراتب + ترب رحلات {monthLabel}. هو{" "}
              <strong className="text-zinc-800">ما للسائق عندك</strong>، وليس دفعةً
              واحدة: الراتب يُصرف في موعده والترب عند التصفية. والسلف والخصومات
              المحمَّلة على التربات ليست مطروحة منه — اطرحها قبل الصرف.
            </p>
            <p className="px-6 py-4 text-[11px] text-zinc-500">
              «مبالغ أخرى» رصيد العهدة غير المصفّى: ما دفعه السائق على العمل ناقص ما
              استلمه — وبيان بنوده مكتوب تحت المبلغ.
            </p>
            <p className="px-6 pb-4 text-[11px] text-zinc-500 print:hidden">
              <strong className="text-zinc-700">«متأخرات»</strong> = ما بقي من شهورٍ
              سابقة، وتحتها الشهور بأسمائها. والنظام لا يعرف إلا ما سُجّل فيه: شهرٌ
              صُرف نقداً ولم يُسجَّل دفعه في شاشة الرواتب يظهر متأخراً وهو مدفوع —
              سجّل المدفوع هناك، أو اضبط «المتأخرات من» لتستبعد ما قبل دخول النظام.
            </p>
          </section>
          )}

          {/* ===== التربات ===== */}
          <section className="print-statement overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm print:overflow-visible print:rounded-none print:border-0 print:shadow-none">
            <div className="bg-zinc-900 px-6 py-5 text-white">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h1 className="text-lg font-bold">{orgName}</h1>
                  <p className="text-sm text-zinc-300">تربات {monthLabel}</p>
                </div>
                <div className="text-left">
                  <div className="text-xs text-zinc-400">إجمالي التربات</div>
                  <div className="text-base font-bold" dir="ltr">
                    {formatCurrency(tTotals.trabs, currencySymbol)}
                  </div>
                </div>
              </div>
            </div>

            {flagged.length > 0 && (
              <div className="border-b border-amber-200 bg-amber-50 px-6 py-2.5 text-xs text-amber-900 print:hidden">
                {formatNumber(flagged.length)} سائق عليه سلف أو خصومات محمّلة على
                التربات أو متبقٍّ من تصفية سابقة — <strong>غير محسوبة هنا</strong> لأن
                الخصومات تُحمَّل على الراتب. راجعها في صفحة السائق قبل الصرف.
              </div>
            )}

            {kindTrabs.length === 0 ? (
              <p className="px-6 py-8 text-center text-sm text-zinc-400">
                لا رحلات في {monthLabel}
              </p>
            ) : (
              <div className="overflow-x-auto border-t border-zinc-200 print:overflow-visible">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-zinc-100 text-right text-xs text-zinc-500">
                      <th className="px-2 py-3 font-medium print:hidden">
                        <input
                          type="checkbox"
                          checked={visibleTrabs.length === kindTrabs.length}
                          onChange={(e) =>
                            setTrabOff(
                              e.target.checked
                                ? {}
                                : Object.fromEntries(
                                    kindTrabs.map((d) => [d.driver_id, true])
                                  )
                            )
                          }
                          className="size-4 rounded border-zinc-300 align-middle accent-zinc-900"
                        />
                      </th>
                      <th className="px-3 py-3 font-medium">السائق</th>
                      <th className="px-3 py-3 font-medium">الفئة</th>
                      <th className="px-3 py-3 font-medium">المورّد</th>
                      <th className="px-3 py-3 font-medium">الرحلات</th>
                      <th className="px-3 py-3 font-medium">إجمالي التربات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(splitByKind
                      ? [...internalTrabs, ...externalTrabs]
                      : kindTrabs
                    ).map((r, idx, arr) => {
                      const off = !!trabOff[r.driver_id];
                      // فاصلٌ بين المجموعتين بمجموعٍ جزئي: الفرق بين
                      // الداخلي والخارجي يُرى في الأرقام لا في عمودٍ وحده
                      const boundary =
                        splitByKind &&
                        idx > 0 &&
                        arr[idx - 1].employment_type !== r.employment_type;
                      return (
                      <Fragment key={r.driver_id}>
                      {boundary && (
                        <tr className="bg-zinc-100 text-xs font-bold text-zinc-700">
                          <td className="px-2 py-2 print:hidden" />
                          <td className="px-3 py-2" colSpan={3}>
                            مجموع سائقي الشركة
                          </td>
                          <td className="px-3 py-2" dir="ltr">
                            {formatNumber(internalTotals.trips)}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap" dir="ltr">
                            {formatCurrency(internalTotals.trabs, currencySymbol)}
                          </td>
                        </tr>
                      )}
                      <tr
                        className={`border-b border-zinc-50 ${
                          off ? "opacity-40 print:hidden" : ""
                        }`}
                      >
                        <td className="px-2 py-2.5 print:hidden">
                          <input
                            type="checkbox"
                            checked={!off}
                            onChange={(e) =>
                              setTrabOff((p) => ({ ...p, [r.driver_id]: !e.target.checked }))
                            }
                            className="size-4 rounded border-zinc-300 align-middle accent-zinc-900"
                          />
                        </td>
                        <td className="px-3 py-2.5 font-medium whitespace-nowrap text-zinc-900">
                          {r.driver_name}
                        </td>
                        <td className="px-3 py-2.5 text-xs text-zinc-500">
                          {r.employment_type === "external" ? "خارجي" : "داخلي"}
                        </td>
                        <td className="px-3 py-2.5 text-zinc-600">{r.vendor_name ?? "—"}</td>
                        <td className="px-3 py-2.5 text-zinc-600" dir="ltr">
                          {formatNumber(r.trips_count)}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap font-bold text-zinc-900" dir="ltr">
                          {formatCurrency(r.total_trabs, currencySymbol)}
                        </td>
                      </tr>
                      </Fragment>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    {splitByKind && (
                      <tr className="bg-zinc-100 text-xs font-bold text-zinc-700">
                        <td className="px-2 py-2 print:hidden" />
                        <td className="px-3 py-2" colSpan={3}>
                          مجموع الخارجيين والموردين
                        </td>
                        <td className="px-3 py-2" dir="ltr">
                          {formatNumber(externalTotals.trips)}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap" dir="ltr">
                          {formatCurrency(externalTotals.trabs, currencySymbol)}
                        </td>
                      </tr>
                    )}
                    <tr className="bg-zinc-50 font-bold text-zinc-900">
                      <td className="px-2 py-3 print:hidden" />
                      <td className="px-3 py-3" colSpan={3}>
                        الإجمالي ({formatNumber(visibleTrabs.length)} سائق)
                      </td>
                      <td className="px-3 py-3" dir="ltr">
                        {formatNumber(tTotals.trips)}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap" dir="ltr">
                        {formatCurrency(tTotals.trabs, currencySymbol)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            <p className="px-6 py-4 text-[11px] text-zinc-500">
              تربات رحلات هذا الشهر. والبابان لا يُجمعان: الراتب يُصرف في موعده
              والتربات عند التصفية، فلكلٍّ إجماليه.
            </p>
          </section>
        </>
      )}
    </div>
  );
}

function Money({ v, c, muted }: { v: number; c: string; muted?: boolean }) {
  return (
    <td
      className={`px-3 py-2.5 whitespace-nowrap ${muted ? "text-zinc-500" : "text-zinc-900"}`}
      dir="ltr"
    >
      {Number(v) ? formatCurrency(v, c) : <span className="text-zinc-300">—</span>}
    </td>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ElementType;
  label: string;
  value: string;
}) {
  return (
    <div className="bg-white px-4 py-3">
      <div className="flex items-center gap-1.5 text-[11px] text-zinc-500">
        <Icon size={13} /> {label}
      </div>
      <div className="mt-1 text-base font-bold text-zinc-900" dir="ltr">
        {value}
      </div>
    </div>
  );
}
