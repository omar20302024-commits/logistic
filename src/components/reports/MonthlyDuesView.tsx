"use client";

import { useState } from "react";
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
 * كشف المستحقات الشهري — بابان لا يُجمعان.
 *
 * 📌 الراتب يُصرف في موعده والتربات عند التصفية، فجمعهما في رقمٍ واحد
 *    يعطي مبلغاً لا يُصرف في يومٍ واحد. لكلٍّ إجماليه ولا إجمالي ثالث.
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
  orgName,
  currencySymbol,
}: {
  salaries: SalaryDueRow[];
  trabs: TrabDueRow[];
  year: number;
  month: number;
  orgName: string;
  currencySymbol: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [exporting, setExporting] = useState(false);

  const monthLabel = `${MONTHS[month - 1]} ${year}`;

  const setMonth = (value: string) => {
    const [y, m] = value.split("-").map(Number);
    const params = new URLSearchParams(searchParams.toString());
    params.set("year", String(y));
    params.set("month", String(m));
    router.push(`${pathname}?${params.toString()}`);
  };

  const sTotals = salaries.reduce(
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
    }),
    { earned: 0, additions: 0, deductions: 0, advances: 0, paid: 0, remaining: 0, arrears: 0, other: 0, total: 0 }
  );

  const tTotals = trabs.reduce(
    (a, r) => ({
      trips: a.trips + Number(r.trips_count || 0),
      trabs: a.trabs + Number(r.total_trabs || 0),
    }),
    { trips: 0, trabs: 0 }
  );

  // ما حُذف من الأعمدة ولم يُحذف من الحساب — يُنبَّه إليه ولا يُحسب
  const flagged = trabs.filter(
    (r) =>
      Number(r.trab_advances || 0) > 0 ||
      Number(r.trab_deductions || 0) > 0 ||
      Number(r.carried_balance || 0) > 0
  );

  const withArrears = salaries.filter((r) => Number(r.arrears || 0) > 0).length;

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
            subtitle: `${monthLabel} · ${formatNumber(salaries.length)} سائق`,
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
              { header: "مبالغ أخرى", key: "other_dues", width: 13, money: true },
              { header: "بيان المبالغ الأخرى", key: "work_expenses_note", width: 40 },
              { header: "الإجمالي المستحق", key: "total_due", width: 16, money: true },
            ],
            rows: salaries.map((r) => ({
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
              other_dues: Number(r.other_dues || 0),
              work_expenses_note: r.work_expenses_note ?? "",
              total_due: Number(r.total_due || 0),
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
            },
            footer: "الرواتب وحدها — التربات في الورقة التالية، ولا يُجمع البابان",
          },
          {
            fileName: "",
            sheetName: "التربات",
            title: `${orgName} — تربات ${monthLabel}`,
            subtitle: `رحلات ${monthLabel} · ${formatNumber(trabs.length)} سائق`,
            columns: [
              { header: "السائق", key: "driver_name", width: 22 },
              { header: "الفئة", key: "kind", width: 14 },
              { header: "المورّد", key: "vendor_name", width: 20 },
              { header: "الرحلات", key: "trips_count", width: 10, ltr: true },
              { header: "إجمالي التربات", key: "total_trabs", width: 16, money: true },
            ],
            rows: trabs.map((r) => ({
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
          <section className="print-statement print-landscape overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm print:overflow-visible print:rounded-none print:border-0 print:shadow-none">
            <div className="bg-zinc-900 px-6 py-5 text-white">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h1 className="text-lg font-bold">{orgName}</h1>
                  <p className="text-sm text-zinc-300">مستحقات الرواتب — {monthLabel}</p>
                </div>
                <div className="text-left">
                  <div className="text-xs text-zinc-400">الإجمالي المستحق</div>
                  <div className="text-base font-bold" dir="ltr">
                    {formatCurrency(sTotals.total, currencySymbol)}
                  </div>
                </div>
              </div>
            </div>

            <div className="print-keep grid grid-cols-2 gap-px border-b border-zinc-200 bg-zinc-200 sm:grid-cols-4 print:grid-cols-4">
              <Stat icon={Users} label="السائقون" value={formatNumber(salaries.length)} />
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
                    <th className="px-3 py-3 font-medium">الإجمالي</th>
                  </tr>
                </thead>
                <tbody>
                  {salaries.map((r) => (
                    <tr key={r.driver_id} className="border-b border-zinc-50 align-top">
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
                          <span className="font-semibold text-red-600">
                            {formatCurrency(r.arrears, currencySymbol)}
                          </span>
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
                      <td className="px-3 py-2.5 whitespace-nowrap font-bold text-zinc-900" dir="ltr">
                        {formatCurrency(r.total_due, currencySymbol)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-zinc-50 font-bold text-zinc-900">
                    <td className="px-3 py-3" colSpan={3}>
                      الإجمالي ({formatNumber(salaries.length)} سائق)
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
                  </tr>
                </tfoot>
              </table>
            </div>

            <p className="px-6 py-4 text-[11px] text-zinc-500">
              «مبالغ أخرى» رصيد العهدة غير المصفّى: ما دفعه السائق على العمل ناقص ما
              استلمه — وبيان بنوده مكتوب تحت المبلغ. و«متأخرات» ما بقي من شهورٍ سابقة.
            </p>
          </section>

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

            {trabs.length === 0 ? (
              <p className="px-6 py-8 text-center text-sm text-zinc-400">
                لا رحلات في {monthLabel}
              </p>
            ) : (
              <div className="overflow-x-auto border-t border-zinc-200 print:overflow-visible">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-zinc-100 text-right text-xs text-zinc-500">
                      <th className="px-3 py-3 font-medium">السائق</th>
                      <th className="px-3 py-3 font-medium">الفئة</th>
                      <th className="px-3 py-3 font-medium">المورّد</th>
                      <th className="px-3 py-3 font-medium">الرحلات</th>
                      <th className="px-3 py-3 font-medium">إجمالي التربات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trabs.map((r) => (
                      <tr key={r.driver_id} className="border-b border-zinc-50">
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
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-zinc-50 font-bold text-zinc-900">
                      <td className="px-3 py-3" colSpan={3}>
                        الإجمالي ({formatNumber(trabs.length)} سائق)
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
