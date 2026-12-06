"use client";

import { useState } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { FileSpreadsheet, Printer, Route, Truck, Banknote, Users } from "lucide-react";
import { formatCurrency, formatNumber } from "@/lib/format";
import { EmptyState } from "@/components/ui/EmptyState";

export type TrabLineRow = {
  trip_date: string;
  trip_number: string | null;
  company_name: string;
  driver_name: string;
  vehicle_no: string | null;
  from_location: string;
  to_location: string;
  branches_count: number;
  extra_points: number;
  base_payment: number;
  extra_payment: number;
  total_payment: number;
};

type Option = { id: string; name: string };

/**
 * تربات السائقين بالسطر — رحلةً رحلةً، بتفصيل الترب.
 *
 * 🔒 لا سعر عميل ولا ربح ولا ديزل هنا إطلاقاً، لا في النوع ولا في
 *    المصدر: الدالة لا تُرجعها أصلاً (#3 و#11). فالملف يصلح أن يُسلَّم
 *    للسائق أو تُراجَع به تربات شهر كامل.
 *
 * 🔑 الترب عمودان: الأساسي للمدينة، والفرق هو ترب المواقع الإضافية.
 *    والإجمالي كما هو مخزَّن — لا يُجمع هنا، فالمخزَّن هو ما صُرف.
 */
export function TrabLinesTable({
  rows,
  drivers,
  companies,
  from,
  to,
  driverId,
  companyId,
  orgName,
  currencySymbol,
}: {
  rows: TrabLineRow[];
  drivers: Option[];
  companies: Option[];
  from: string;
  to: string;
  driverId: string;
  companyId: string;
  orgName: string;
  currencySymbol: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [exporting, setExporting] = useState(false);

  const setParam = (updates: Record<string, string>) => {
    const params = new URLSearchParams(searchParams.toString());
    Object.entries(updates).forEach(([k, v]) => (v ? params.set(k, v) : params.delete(k)));
    router.push(`${pathname}?${params.toString()}`);
  };

  const totals = rows.reduce(
    (a, r) => ({
      base: a.base + Number(r.base_payment || 0),
      extra: a.extra + Number(r.extra_payment || 0),
      total: a.total + Number(r.total_payment || 0),
      points: a.points + Number(r.branches_count || 0),
    }),
    { base: 0, extra: 0, total: 0, points: 0 }
  );

  const driversCount = new Set(rows.map((r) => r.driver_name)).size;

  const handleExport = async () => {
    setExporting(true);
    try {
      // التحميل عند الطلب: exceljs كبيرة، فلا يدفع ثمنها إلا من يصدّر فعلاً
      const { exportToExcel } = await import("@/lib/excel");
      await exportToExcel({
        fileName: `تربات_السائقين_${from}_${to}`,
        sheetName: "تربات السائقين",
        title: `${orgName} — تربات السائقين`,
        subtitle: `من ${from} إلى ${to} · ${formatNumber(rows.length)} رحلة`,
        columns: [
          { header: "التاريخ", key: "trip_date", width: 12, ltr: true },
          { header: "رقم الرحلة", key: "trip_number", width: 14, ltr: true },
          { header: "العميل", key: "company_name", width: 24 },
          { header: "السائق", key: "driver_name", width: 20 },
          { header: "السيارة", key: "vehicle_no", width: 12, ltr: true },
          { header: "تحميل من", key: "from_location", width: 20 },
          { header: "تنزيل في", key: "to_location", width: 20 },
          { header: "عدد المواقع", key: "branches_count", width: 11, ltr: true },
          { header: "الترب الأساسي", key: "base_payment", width: 14, money: true },
          { header: "ترب المواقع", key: "extra_payment", width: 13, money: true },
          { header: "الإجمالي", key: "total_payment", width: 14, money: true },
        ],
        rows: rows.map((r) => ({
          trip_date: r.trip_date,
          trip_number: r.trip_number ?? "—",
          company_name: r.company_name,
          driver_name: r.driver_name,
          vehicle_no: r.vehicle_no ?? "—",
          from_location: r.from_location,
          to_location: r.to_location,
          branches_count: Number(r.branches_count || 0),
          base_payment: Number(r.base_payment || 0),
          extra_payment: Number(r.extra_payment || 0),
          total_payment: Number(r.total_payment || 0),
        })),
        totals: {
          trip_date: "الإجمالي",
          company_name: `${formatNumber(rows.length)} رحلة`,
          driver_name: `${formatNumber(driversCount)} سائق`,
          branches_count: totals.points,
          base_payment: totals.base,
          extra_payment: totals.extra,
          total_payment: totals.total,
        },
        footer: "تقرير التربات — لا يتضمّن سعر العميل ولا الربح",
      });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm print:hidden">
        <Field label="من تاريخ">
          <input
            type="date"
            dir="ltr"
            value={from}
            onChange={(e) => setParam({ from: e.target.value })}
            className="rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-900"
          />
        </Field>
        <Field label="إلى تاريخ">
          <input
            type="date"
            dir="ltr"
            value={to}
            onChange={(e) => setParam({ to: e.target.value })}
            className="rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-900"
          />
        </Field>
        <Field label="السائق">
          <select
            value={driverId}
            onChange={(e) => setParam({ driver: e.target.value })}
            className="rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-900"
          >
            <option value="">كل السائقين</option>
            {drivers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="العميل">
          <select
            value={companyId}
            onChange={(e) => setParam({ company: e.target.value })}
            className="rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-900"
          >
            <option value="">كل العملاء</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>

        <div className="mr-auto flex items-center gap-2">
          <button
            type="button"
            onClick={handleExport}
            disabled={exporting || rows.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-sm font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
          >
            <FileSpreadsheet size={15} /> {exporting ? "جارٍ التصدير..." : "تصدير Excel"}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={rows.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-4 py-2 text-sm font-semibold text-white hover:bg-zinc-800 disabled:opacity-50"
          >
            <Printer size={15} /> طباعة
          </button>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-2xl border border-zinc-200 bg-white shadow-sm">
          <EmptyState
            icon={Route}
            title="لا توجد رحلات في هذه الفترة"
            description="وسّع الفترة أو أزِل الفلاتر"
          />
        </div>
      ) : (
        <div className="print-statement print-landscape overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm print:overflow-visible print:rounded-none print:border-0 print:shadow-none">
          <div className="bg-zinc-900 px-6 py-5 text-white">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="text-lg font-bold">{orgName}</h1>
                <p className="text-sm text-zinc-300">تقرير تربات السائقين</p>
              </div>
              <div className="text-left">
                <div className="text-xs text-zinc-400">الفترة</div>
                <div className="text-sm font-bold" dir="ltr">
                  {from} ← {to}
                </div>
              </div>
            </div>
          </div>

          <div className="print-keep grid grid-cols-2 gap-px border-b border-zinc-200 bg-zinc-200 sm:grid-cols-4 print:grid-cols-4">
            <Stat icon={Route} label="الرحلات" value={formatNumber(rows.length)} />
            <Stat icon={Users} label="السائقون" value={formatNumber(driversCount)} />
            <Stat icon={Truck} label="المواقع" value={formatNumber(totals.points)} />
            <Stat
              icon={Banknote}
              label="إجمالي التربات"
              value={formatCurrency(totals.total, currencySymbol)}
            />
          </div>

          <div className="overflow-x-auto border-t border-zinc-200 print:overflow-visible">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-100 text-right text-xs text-zinc-500">
                  <th className="px-3 py-3 font-medium">التاريخ</th>
                  <th className="px-3 py-3 font-medium">العميل</th>
                  <th className="px-3 py-3 font-medium">السائق</th>
                  <th className="px-3 py-3 font-medium">تحميل من</th>
                  <th className="px-3 py-3 font-medium">تنزيل في</th>
                  <th className="px-3 py-3 font-medium">المواقع</th>
                  <th className="px-3 py-3 font-medium">الترب الأساسي</th>
                  <th className="px-3 py-3 font-medium">ترب المواقع</th>
                  <th className="px-3 py-3 font-medium">الإجمالي</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={`${r.trip_number}-${i}`} className="border-b border-zinc-50">
                    <td className="px-3 py-2.5 whitespace-nowrap text-zinc-600" dir="ltr">
                      {r.trip_date}
                    </td>
                    <td className="px-3 py-2.5 text-zinc-700">{r.company_name}</td>
                    <td className="px-3 py-2.5 font-medium whitespace-nowrap text-zinc-900">
                      {r.driver_name}
                    </td>
                    <td className="px-3 py-2.5 text-zinc-600">{r.from_location}</td>
                    <td className="px-3 py-2.5 text-zinc-600">{r.to_location}</td>
                    <td className="px-3 py-2.5 text-zinc-600" dir="ltr">
                      {formatNumber(r.branches_count)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-zinc-700" dir="ltr">
                      {formatCurrency(r.base_payment, currencySymbol)}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-zinc-600" dir="ltr">
                      {r.extra_payment > 0
                        ? formatCurrency(r.extra_payment, currencySymbol)
                        : "—"}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-bold text-zinc-900" dir="ltr">
                      {formatCurrency(r.total_payment, currencySymbol)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-zinc-50 font-bold text-zinc-900">
                  <td className="px-3 py-3" colSpan={5}>
                    الإجمالي ({formatNumber(rows.length)} رحلة)
                  </td>
                  <td className="px-3 py-3" dir="ltr">
                    {formatNumber(totals.points)}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap" dir="ltr">
                    {formatCurrency(totals.base, currencySymbol)}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap" dir="ltr">
                    {formatCurrency(totals.extra, currencySymbol)}
                  </td>
                  <td className="px-3 py-3 whitespace-nowrap" dir="ltr">
                    {formatCurrency(totals.total, currencySymbol)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          <p className="px-6 py-4 text-[11px] text-zinc-500">
            الترب الأساسي ترب المدينة، وترب المواقع هو الفرق بينه وبين إجمالي الرحلة.
            ولا يتضمّن هذا التقرير سعر العميل ولا الربح — فيصلح أن يُسلَّم للسائق.
          </p>
        </div>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-xs font-medium text-zinc-500">{label}</label>
      {children}
    </div>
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
